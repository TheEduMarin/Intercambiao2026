#!/usr/bin/env bash
# Smoke test del API: crea grupo, suma amigos, sortea y verifica las reglas.
set -euo pipefail
API="${API:-http://localhost:4000/api}"
J=$(mktemp -d)
c() { echo "$J/$1.jar"; }
post() { curl -s -c "$(c "$1")" -b "$(c "$1")" -H 'Content-Type: application/json' -X "$2" "$API$3" ${4:+-d "$4"}; }
get()  { curl -s -c "$(c "$1")" -b "$(c "$1")" "$API$2"; }
jq_() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(eval('o'+process.argv[1]))})" "$1"; }

echo "== health =="; curl -s "$API/health"; echo

echo "== crear grupo (Sofi = organizador) =="
OUT=$(post sofi POST /groups '{"groupName":"Navidad 2026","yourName":"Sofi","pin":"1234","budget":"150 Bs","exchangeDate":"24/12/2026","description":"Nada de calcetines"}')
CODE=$(echo "$OUT" | jq_ ".group.code")
echo "codigo=$CODE"

echo "== se unen 3 amigos =="
for n in Ana Bruno Carla; do
  post "$n" POST /groups/join "{\"code\":\"$CODE\",\"name\":\"$n\",\"pin\":\"4321\"}" | jq_ ".me.name"
done

echo "== nombre duplicado (espera 409) =="
post dup POST /groups/join "{\"code\":\"$CODE\",\"name\":\"ana\",\"pin\":\"9999\"}" | jq_ ".error"
echo "== PIN malo (espera 401) =="
post bad POST /login "{\"code\":\"$CODE\",\"name\":\"Ana\",\"pin\":\"0000\"}" | jq_ ".error"
echo "== sin sesion (espera 401) =="
curl -s "$API/group" | jq_ ".error"

echo "== lista de deseos de Ana =="
post Ana PATCH /me '{"wishlist":"Libros de ciencia ficcion"}' | jq_ ".me.wishlist"

echo "== Ana intenta sortear (espera 403) =="
post Ana POST /group/draw | jq_ ".error"

echo "== programar el sorteo =="
PASADO=$(node -e "console.log(new Date(Date.now()-60000).toISOString())")
LEJOS=$(node -e "console.log(new Date(Date.now()+400*86400000).toISOString())")
PRONTO=$(node -e "console.log(new Date(Date.now()+3600000).toISOString())")
echo -n "Ana programa (espera 403): "; post Ana PUT /group/schedule "{\"drawAt\":\"$PRONTO\"}" | jq_ ".error"
echo -n "fecha pasada (espera 400): "; post sofi PUT /group/schedule "{\"drawAt\":\"$PASADO\"}" | jq_ ".error"
echo -n "fecha a 400 dias (espera 400): "; post sofi PUT /group/schedule "{\"drawAt\":\"$LEJOS\"}" | jq_ ".error"
echo -n "fecha basura (espera 400): "; post sofi PUT /group/schedule '{"drawAt":"manana"}' | jq_ ".error"
echo -n "programada ok: "; post sofi PUT /group/schedule "{\"drawAt\":\"$PRONTO\"}" | jq_ ".group.drawAt"
echo -n "la ve un participante: "; get Ana /group | jq_ ".group.drawAt"
echo -n "cancelada: "; post sofi PUT /group/schedule '{"drawAt":null}' | jq_ ".group.drawAt"

echo "== privacidad del seguimiento (antes del sorteo) =="
echo -n "Sofi ve revealedCount: "; get sofi /group | jq_ ".group.revealedCount"
echo -n "Ana NO ve revealedCount: "; get Ana /group | jq_ ".group.revealedCount"
echo -n "Ana NO ve si otros vieron: "; get Ana /group | jq_ ".group.members.find(m=>!m.isYou).hasRevealed"

echo "== Sofi excluye a Ana<->Bruno y sortea =="
ANA=$(get sofi /group | jq_ ".group.members.find(m=>m.name==='Ana').id")
BRU=$(get sofi /group | jq_ ".group.members.find(m=>m.name==='Bruno').id")
post sofi PUT /group/exclusions "{\"pairs\":[[\"$ANA\",\"$BRU\"]]}" | jq_ ".group.exclusions.length"
post sofi POST /group/draw | jq_ ".group.drawnAt"

echo "== cada uno ve solo lo suyo =="
for n in sofi Ana Bruno Carla; do
  echo -n "$n -> "; get "$n" /assignment | jq_ ".receiver.name"
done

echo "== /group nunca expone assignments =="
get sofi /group | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{console.log(/assignment/i.test(s)?'FUGA DE DATOS':'ok: sin assignments en el payload')})"

echo "== el organizador ve quien ya miro, no que le toco =="
echo -n "Sofi, revealedCount: "; get sofi /group | jq_ ".group.revealedCount + ' de ' + o.group.memberCount"
echo -n "Sofi ve quien ya vio: "; get sofi /group | jq_ ".group.members.map(m=>m.name+':'+m.hasRevealed).join(' ')"
echo -n "Ana no ve eso de otros: "; get Ana /group | jq_ ".group.members.filter(m=>!m.isYou).map(m=>m.name+':'+m.hasRevealed).join(' ')"
echo -n "ni siquiera Sofi ve assignments: "; get sofi /group | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{console.log(/assignments|receiver/i.test(s)?'FUGA':'ok')})"

echo "== reiniciar sorteo ya visto (espera 409) =="
post sofi POST /group/reset-draw | jq_ ".error"
echo "== unirse con sorteo hecho (espera 409) =="
post late POST /groups/join "{\"code\":\"$CODE\",\"name\":\"Dani\",\"pin\":\"1111\"}" | jq_ ".error"
echo "== logout y /me =="
post Ana POST /logout > /dev/null
get Ana /me | jq_ ".authenticated"
echo "== login de nuevo =="
post Ana POST /login "{\"code\":\"$CODE\",\"name\":\"ANA\",\"pin\":\"4321\"}" | jq_ ".me.name"
rm -rf "$J"
echo "== TODO OK =="
