import mongoose from 'mongoose';
import { getSettings } from '../settings/settings.service.js';
import { Order } from './order.model.js';

/**
 * Tax invoice numbers. GST asks for one series per financial year (April
 * to March), numbered one after another with no gaps or repeats, at most 16
 * characters: VS/26-27/00001.
 *
 * The number is given when the parcel ships (the invoice date), inside the
 * same transaction as the status change, from a counter document that
 * MongoDB increments atomically: two orders shipped at the same moment get
 * two different numbers, and a dropped transaction gives its number back.
 * The seller's details are copied onto the order then, so changing Settings
 * later never changes an invoice already issued.
 */
const counterSchema = new mongoose.Schema(
  { _id: { type: String }, seq: { type: Number, default: 0 } },
  { versionKey: false },
);
export const Counter = mongoose.models.Counter ?? mongoose.model('Counter', counterSchema);

export const INVOICE_PREFIX = 'VS';

/** The Indian financial year of a date (IST): 2026-12-18 → { from: 2026, label: '26-27' }. */
export function financialYear(date = new Date()) {
  const ist = new Date(new Date(date).getTime() + 5.5 * 3600 * 1000);
  const year = ist.getUTCFullYear();
  const from = ist.getUTCMonth() >= 3 ? year : year - 1;
  const two = (n) => String(n % 100).padStart(2, '0');
  return { from, label: `${two(from)}-${two(from + 1)}` };
}

/**
 * Gives `order` its invoice number, once (an order that already has one keeps
 * it). Runs in the caller's transaction. Returns the order as saved.
 */
export async function issueInvoice(order, session, now = new Date()) {
  if (order.invoice?.number) return order;
  const { legal } = await getSettings();
  const fy = financialYear(now);
  const counter = await Counter.findOneAndUpdate(
    { _id: `invoice-${fy.label}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, session },
  );
  const number = `${INVOICE_PREFIX}/${fy.label}/${String(counter.seq).padStart(5, '0')}`;
  return Order.findOneAndUpdate(
    { _id: order._id, 'invoice.number': null },
    {
      $set: {
        invoice: {
          number,
          date: now,
          seller: {
            name: legal.businessName,
            gstin: legal.gstin || null,
            address: legal.address,
          },
        },
      },
    },
    { new: true, session },
  );
}

/** What the invoice shows (shopper and admin). null until the parcel ships. */
export const invoiceView = (o) =>
  o.invoice?.number
    ? { number: o.invoice.number, date: o.invoice.date, seller: o.invoice.seller }
    : null;
