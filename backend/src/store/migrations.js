/**
 * Migraciones del esquema, en orden. Para cambiar la base se agrega una entrada
 * nueva al final; nunca se edita una ya aplicada (las bases que ya la corrieron
 * no volverían a hacerlo y quedarían distintas a las nuevas).
 *
 * Cada `sql` corre dentro de una transacción: o se aplica entera o no se aplica.
 */
export const migraciones = [
  {
    id: 1,
    nombre: 'esquema inicial',
    sql: `
      create table amigo_groups (
        id         text primary key,
        code       text not null unique,
        data       jsonb not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
    `,
  },
];
