import { config } from './config.js';
import * as jsonStore from './store/json.js';
import * as postgresStore from './store/postgres.js';

/**
 * Fachada del almacenamiento. El resto de la app solo usa read() y write(), sin
 * saber dónde terminan los datos: con DATABASE_URL va a Postgres, y si no, a un
 * archivo JSON local.
 */
const store = config.database.url ? postgresStore : jsonStore;

export const backendName = store.name;
export const init = store.init;
export const read = store.read;
export const write = store.write;
export const close = store.close;
