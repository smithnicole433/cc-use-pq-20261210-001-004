export class Rejected extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function need(condition, code, message, status) {
  if (!condition) throw new Rejected(code, message, status);
}

export function code(value, label) {
  need(typeof value === 'string' && /^[A-Z][A-Z0-9-]{0,55}$/.test(value),
    'code', label + '编号无效');
  return value;
}

export function number(value, min, max, label) {
  need(Number.isSafeInteger(value) && value >= min && value <= max,
    'number', label + '须在 ' + min + ' 至 ' + max + ' 之间');
  return value;
}

export function words(value, length, label) {
  need(typeof value === 'string' && value.trim() && value.trim().length <= length,
    'text', label + '缺失或过长');
  return value.trim();
}

export function choice(table, id, label) {
  need(typeof id === 'string' && Object.hasOwn(table, id), 'unknown', label + '不存在', 404);
  return table[id];
}

export function list(value, low, high, label, transform) {
  need(Array.isArray(value) && value.length >= low && value.length <= high,
    'list', label + '数量超出范围');
  return Array.from(value, transform);
}

export function distinct(values, label) {
  need(new Set(values).size === values.length, 'duplicate', label + '有重复项');
}

export function object(value) {
  need(value && Object.getPrototypeOf(value) === Object.prototype, 'object', '提交内容须为对象');
  return value;
}
