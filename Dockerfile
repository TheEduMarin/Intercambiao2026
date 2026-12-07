# Imagen única: compila el frontend y lo sirve el mismo proceso que el API.
FROM node:20-alpine AS build
WORKDIR /app
COPY frontend/package*.json frontend/
RUN npm --prefix frontend ci
COPY frontend/ frontend/
RUN npm --prefix frontend run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY backend/package*.json backend/
RUN npm --prefix backend ci --omit=dev
COPY backend/ backend/
COPY --from=build /app/frontend/dist frontend/dist
EXPOSE 4000
# El servidor aplica las migraciones pendientes al arrancar.
CMD ["node", "backend/src/server.js"]
