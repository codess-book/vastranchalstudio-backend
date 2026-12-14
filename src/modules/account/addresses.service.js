import { AppError } from '../../utils/AppError.js';
import { MAX_ADDRESSES } from './customer.model.js';

/**
 * The shopper's saved delivery addresses, newest first. There is always
 * exactly one default while any address exists (the checkout picks it).
 * Every change answers with the whole list, which is small.
 */
const FIELDS = [
  'name',
  'phone',
  'email',
  'pincode',
  'line1',
  'line2',
  'landmark',
  'city',
  'state',
  'type',
];

const toAddress = (a) => ({
  id: String(a._id),
  ...Object.fromEntries(FIELDS.map((field) => [field, a[field] ?? ''])),
  isDefault: a.isDefault,
});

export const listAddresses = (customer) => customer.addresses.map(toAddress);

function find(customer, id) {
  const address = customer.addresses.id(id);
  if (!address) throw AppError.notFound('ADDRESS_NOT_FOUND', 'This address is no longer saved');
  return address;
}

/** One default: `chosen` if given, else the current one, else the newest. */
function settleDefault(customer, chosen) {
  const list = customer.addresses;
  const current = chosen ?? list.find((a) => a.isDefault) ?? list[0];
  for (const a of list) a.isDefault = a === current;
}

async function saved(customer) {
  await customer.save();
  return listAddresses(customer);
}

export async function addAddress(customer, body) {
  if (customer.addresses.length >= MAX_ADDRESSES) {
    throw AppError.unprocessable('ADDRESS_LIMIT', 'Too many saved addresses', {
      params: { count: MAX_ADDRESSES },
    });
  }
  customer.addresses.unshift(body);
  const added = customer.addresses[0];
  settleDefault(customer, body.isDefault ? added : undefined);
  return saved(customer);
}

export async function updateAddress(customer, id, body) {
  const address = find(customer, id);
  for (const field of FIELDS) address[field] = body[field];
  // Unticking "default" on the default keeps it: another must be chosen instead.
  settleDefault(customer, body.isDefault ? address : undefined);
  return saved(customer);
}

export async function setDefaultAddress(customer, id) {
  settleDefault(customer, find(customer, id));
  return saved(customer);
}

export async function removeAddress(customer, id) {
  find(customer, id).deleteOne();
  settleDefault(customer);
  return saved(customer);
}
