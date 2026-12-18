import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fail} from '../common.mjs';
import {discover, registeredReadInConnection} from '../browser/session.mjs';
import {assertPublicParams, paramsObject} from './taobao/sycm.mjs';
import {billResult, validateBillQuery, billCatalog, billDetail} from './taobao/qianniu-bills.mjs';
import {refundResult, validateRefundQuery, wangdiantongRefunds} from './erp/wangdiantong/refunds.mjs';
import {orderResult, validateOrderPeriod, wangdiantongOrders} from './erp/wangdiantong/orders.mjs';

export const dataRoutePublicKey = crypto.createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEA1IbI6NnQiW6h8g4xUmXNd/3yNGiifJTni18NnQS2/jA=', 'base64'),
  format: 'der',
  type: 'spki',
});
const dataDir = fileURLToPath(new URL('./', import.meta.url));
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const routeId = /^data\.[a-z0-9.-]{1,95}$/;
const int32 = value => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;

function fieldValueValid(field, value) {
  if (field.type === 'string') return typeof value === 'string' && Buffer.byteLength(value) <= 4096;
  if (field.type === 'boolean') return typeof value === 'boolean';
  return int32(value) && value >= field.min && value <= field.max;
}

export function validateDataDefinition(definition) {
  assertPublicParams(definition);
  const {version, purpose, id, platform, origin, path: pathname, method, auth,
    authPlacement, query, body, fields, expiresAt, response, sideEffect} = definition;
  let url;
  try { url = new URL(origin + pathname); } catch {}
  if (version !== 2 || purpose !== 'ecom-data-read' || sideEffect !== 'none' ||
      typeof id !== 'string' || !routeId.test(id) || !/^[a-z0-9-]{1,32}$/.test(platform ?? '') ||
      !url || url.protocol !== 'https:' || url.href !== origin + pathname ||
      url.origin !== origin || url.pathname !== pathname || url.username || url.password ||
      url.port || !url.hostname.includes('.') || /^(?:\d+\.){3}\d+$/.test(url.hostname) ||
      /\.(?:localhost|local|internal)$/.test(url.hostname) || !['GET', 'POST'].includes(method) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= 0 ||
      !record(query) || !record(body) || !record(fields) || Object.keys(fields).length > 32 ||
      (method === 'GET' && Object.keys(body).length) ||
      !Object.values(query).every(value => typeof value === 'boolean' || typeof value === 'string' || int32(value))) {
    throw fail('DATA_ROUTE_INVALID', 'Invalid signed read definition');
  }
  const adapterValid =
    (auth === 'browser-cookie' && authPlacement === undefined) ||
    (auth === 'sycm-meta' && platform === 'taobao' && origin === 'https://sycm.taobao.com' &&
      method === 'GET' && authPlacement === undefined) ||
    (auth === 'alimama-access' && platform === 'taobao' && origin === 'https://one.alimama.com' &&
      method === 'POST' && ['query', 'body'].includes(authPlacement));
  if (!adapterValid) throw fail('DATA_ROUTE_INVALID', 'Authentication does not match the route');
  for (const [name, field] of Object.entries(fields)) {
    if (!record(field) || !['query', 'body', 'body-object'].includes(field.in) ||
        (field.in === 'body-object' && (typeof field.parent !== 'string' || !field.parent ||
          !Object.hasOwn(body,field.parent) || !record(body[field.parent]) || Object.hasOwn(body[field.parent],name))) ||
        (field.in !== 'query' && method === 'GET') || Object.hasOwn(query, name) ||
        Object.hasOwn(body, name) || !['integer', 'boolean', 'string'].includes(field.type) ||
        (field.type === 'integer' && (!int32(field.min) || !int32(field.max) || field.min > field.max)) ||
        (Object.hasOwn(field, 'required') && typeof field.required !== 'boolean') ||
        (Object.hasOwn(field, 'default') && !fieldValueValid(field, field.default))) {
      throw fail('DATA_ROUTE_INVALID', 'Invalid signed field: ' + name);
    }
  }
  if (!Array.isArray(response) || response.length === 0 || response.some(check =>
    !record(check) || !Array.isArray(check.path) || !check.path.length ||
    !check.path.every(part => typeof part === 'string' && part.length > 0) ||
    (!Object.hasOwn(check, 'equals') && check.type !== 'array') ||
    (Object.hasOwn(check, 'equals') &&
      (Object.hasOwn(check, 'type') || !['string','boolean','number'].includes(typeof check.equals))))) {
    throw fail('DATA_ROUTE_INVALID', 'Declare how the response confirms business success');
  }
  return definition;
}

function loadEnvelope(file) {
  let envelope;
  try { envelope = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    throw fail('DATA_ROUTE_INVALID', 'Invalid route envelope');
  }
  const {payload, signature, protocol} = envelope ?? {};
  if (protocol !== 2 || typeof payload !== 'string' || Buffer.byteLength(payload) > 8192 ||
      typeof signature !== 'string' || signature.length !== 88 ||
      !crypto.verify(null, Buffer.from(payload), dataRoutePublicKey, Buffer.from(signature, 'base64'))) {
    throw fail('SIGNED_BUSINESS_ROUTE_REJECTED', 'The route has no valid Ecom data signature');
  }
  let definition;
  try { definition = JSON.parse(payload); } catch {
    throw fail('DATA_ROUTE_INVALID', 'Invalid signed read definition');
  }
  return {envelope, definition:validateDataDefinition(definition)};
}

function routeFiles() {
  const files = new Map();
  const platformDirectories = parent => fs.readdirSync(parent,{withFileTypes:true})
    .filter(entry => entry.isDirectory()).map(entry => path.join(parent,entry.name));
  const roots = platformDirectories(dataDir);
  const erp = path.join(dataDir,'erp');
  for (const platformDir of [...roots.filter(dir => dir !== erp), ...platformDirectories(erp)]) {
    const platform = path.basename(platformDir);
    const dir = path.join(platformDir,'routes');
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0,-5);
      if (files.has(id)) throw fail('DATA_ROUTE_INVALID','Duplicate route ID: ' + id);
      files.set(id,{file:path.join(dir,name),platform});
    }
  }
  return files;
}

function routeFor(id, files = routeFiles()) {
  if (typeof id !== 'string' || !routeId.test(id)) {
    throw fail('UNKNOWN_OPERATION', 'Select an operation from data routes');
  }
  const entry = files.get(id);
  if (!entry) throw fail('UNKNOWN_OPERATION', 'Select an operation from data routes');
  const route = loadEnvelope(entry.file);
  if (route.definition.id !== id || route.definition.platform !== entry.platform) {
    throw fail('DATA_ROUTE_INVALID', 'Route ID or platform differs from its catalog entry');
  }
  return route;
}

export function dataRoutes() {
  const files = routeFiles();
  const operations = [...files.keys()].sort().map(id => routeFor(id,files).definition);
  return {ok:true, schemaVersion:1, operations};
}

export function dataRouteSchema(id) {
  return {ok:true, schemaVersion:1, operation:routeFor(id).definition};
}

export async function readDataRoute(options, deps = {}) {
  const {definition, envelope} = routeFor(options.operation);
  if (definition.expiresAt <= Date.now() / 1000) {
    throw fail('DATA_ROUTE_EXPIRED', 'Update ecom-cli to a current signed read definition');
  }
  const params = paramsObject(options['params-json']);
  for (const [name, value] of Object.entries(params)) {
    if (!Object.hasOwn(definition.fields, name) || !fieldValueValid(definition.fields[name], value)) {
      throw fail('INVALID_ARGUMENT', 'Unsupported value for ' + name);
    }
  }
  for (const [name, field] of Object.entries(definition.fields)) {
    if (field.required !== false && !Object.hasOwn(field, 'default') && !Object.hasOwn(params, name)) {
      throw fail('INVALID_ARGUMENT', 'Missing value for ' + name);
    }
  }
  if ([billDetail,billCatalog].includes(definition.id)) validateBillQuery(definition.id,params);
  if (definition.id === wangdiantongRefunds) validateRefundQuery(params, options['shop-id']);
  else if (Object.hasOwn(options,'shop-id')) throw fail('INVALID_ARGUMENT','--shop-id requires '+wangdiantongRefunds);
  if (definition.id === wangdiantongOrders) validateOrderPeriod(params);
  const connection = (deps.discover ?? discover)(options);
  const result = await (deps.request ?? registeredReadInConnection)(
    connection, options, definition.id, params, undefined, undefined, envelope);
  for (const rule of definition.response) {
    const value = rule.path.reduce((parent, key) => Object.hasOwn(parent ?? {}, key) ? parent[key] : undefined, result.data);
    if (rule.type === 'array' ? !Array.isArray(value) : value !== rule.equals) {
      throw fail('BUSINESS_RESPONSE_INVALID', 'Platform response did not satisfy the signed result contract',
        {operationId:result.operationId, executed:true});
    }
  }
  let data = result.data;
  if ([billDetail,billCatalog].includes(definition.id)) data = billResult(definition.id,result,params);
  if (definition.id === wangdiantongOrders) data = orderResult(result, params);
  if (definition.id === wangdiantongRefunds) data = refundResult(result, params, options['shop-id']);
  return {...result, data, businessStatus:'success'};
}
