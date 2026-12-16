/**
 * Automatic GST invoices through Zelorich eBill.
 *
 * Online orders are invoiced when PayU confirms payment. COD orders are
 * invoiced when they are dispatched, so orders cancelled before shipping
 * never get an invoice that has to be reversed.
 *
 * Settings (Render → Environment):
 *   EBILL_API_KEY           required. Without it, invoicing is switched off.
 *   EBILL_API_URL           optional, defaults to the live developer endpoint.
 *   EBILL_GST_RATE          optional, GST % for products (default 5).
 *   EBILL_CHARGES_GST_RATE  optional, GST % for shipping / COD fee lines (default: same as products).
 *
 * The result is kept on the order inside shippingAddress.invoice, so no
 * database change is needed.
 */
const prisma = require('../config/db');

const EBILL_API_URL = process.env.EBILL_API_URL || 'https://api.ebill.zelorich.com/api/v1/developer/invoices';
const CHANNEL_NAME = 'MantraAQ Website';

// GST state codes, keyed by lower-case state / UT name as the checkout form sends it.
const GST_STATE_CODES = {
  'jammu and kashmir': '01', 'jammu & kashmir': '01', 'himachal pradesh': '02', punjab: '03',
  chandigarh: '04', uttarakhand: '05', uttaranchal: '05', haryana: '06', delhi: '07',
  'nct of delhi': '07', rajasthan: '08', 'uttar pradesh': '09', bihar: '10', sikkim: '11',
  'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16',
  meghalaya: '17', assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', orissa: '21',
  chhattisgarh: '22', 'madhya pradesh': '23', gujarat: '24',
  'dadra and nagar haveli and daman and diu': '26', 'dadra and nagar haveli': '26', 'daman and diu': '26',
  maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32', 'tamil nadu': '33',
  puducherry: '34', pondicherry: '34', 'andaman and nicobar islands': '35', 'andaman & nicobar islands': '35',
  telangana: '36', 'andhra pradesh': '37', ladakh: '38',
};

function stateCodeFor(stateName) {
  if (!stateName) return undefined;
  const key = String(stateName).trim().toLowerCase().replace(/\s+/g, ' ');
  return GST_STATE_CODES[key];
}

const round2 = (n) => Math.round(Number(n) * 100) / 100;

function rateFrom(envValue, fallback) {
  const n = Number(envValue);
  return Number.isFinite(n) && envValue !== undefined && envValue !== '' ? n : fallback;
}

function isCodOrder(order) {
  const addr = order.shippingAddress || {};
  return addr.paymentMethod === 'COD' || (order.paymentId || '').startsWith('cod');
}

/** Build the eBill request body for an order (with orderLineItems loaded). */
function buildInvoicePayload(order) {
  const addr = order.shippingAddress || {};
  const productRate = rateFrom(process.env.EBILL_GST_RATE, 5);
  const chargesRate = rateFrom(process.env.EBILL_CHARGES_GST_RATE, productRate);

  const lines = order.orderLineItems || [];
  const subtotal = lines.reduce((s, li) => s + li.priceAtPurchase * li.quantity, 0);
  const discount = Math.min(Number(order.discountAmount) || 0, subtotal);
  // A coupon lowers every product's price by the same share, so the invoice
  // total matches what the customer actually paid.
  const keepShare = subtotal > 0 ? (subtotal - discount) / subtotal : 1;

  const items = lines.map((li) => ({
    name: [li.productName, li.variantTitle].filter(Boolean).join(' ') || 'Product',
    quantity: li.quantity,
    unitPrice: round2(li.priceAtPurchase * keepShare),
    gstRate: productRate,
  }));

  const shippingCharge = Number(addr.shippingCharge) || 0;
  const codFee = Number(addr.codFee) || 0;
  if (shippingCharge > 0) items.push({ name: 'Shipping charges', quantity: 1, unitPrice: round2(shippingCharge), gstRate: chargesRate });
  if (codFee > 0) items.push({ name: 'COD charges', quantity: 1, unitPrice: round2(codFee), gstRate: chargesRate });

  const cod = isCodOrder(order);
  const address = {
    city: addr.city || undefined,
    stateCode: stateCodeFor(addr.state),
    pincode: addr.postalCode ? String(addr.postalCode) : undefined,
  };

  return {
    externalOrderNumber: order.id.slice(0, 8).toUpperCase(),
    channelName: CHANNEL_NAME,
    customer: {
      name: addr.name || 'Customer',
      mobile: addr.phone ? String(addr.phone).replace(/\D/g, '').slice(-10) : undefined,
      email: addr.email || undefined,
      address,
    },
    items,
    payment: cod
      ? { isPaid: false, paymentMethod: 'COD' }
      : {
          isPaid: true,
          paymentMethod: 'ONLINE',
          gatewayName: 'PayU',
          transactionReference: order.paymentId || order.payuTxnId,
        },
  };
}

/** Pull the useful bits out of eBill's reply, whatever shape it has. */
function summariseResponse(body) {
  const d = (body && (body.data || body.invoice)) || body || {};
  return {
    invoiceId: d.id || d._id || d.invoiceId || null,
    invoiceNumber: d.invoiceNumber || d.number || d.invoiceNo || null,
    pdfUrl: d.pdfUrl || d.pdf || d.invoicePdfUrl || d.url || null,
  };
}

async function saveInvoiceState(orderId, invoice) {
  const fresh = await prisma.order.findUnique({ where: { id: orderId }, select: { shippingAddress: true } });
  const shippingAddress = { ...((fresh && fresh.shippingAddress) || {}), invoice };
  await prisma.order.update({ where: { id: orderId }, data: { shippingAddress } });
}

/**
 * Create the GST invoice for an order once. Never throws: a failed invoice
 * must not break checkout. Returns { ok, skipped?, invoice?, error? }.
 * Pass { force: true } to retry after a failure (admin button).
 */
async function createInvoiceForOrder(orderOrId, { force = false } = {}) {
  const apiKey = process.env.EBILL_API_KEY;
  if (!apiKey) return { ok: false, skipped: true, error: 'EBILL_API_KEY is not set.' };

  try {
    const orderId = typeof orderOrId === 'string' ? orderOrId : orderOrId.id;
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { orderLineItems: true } });
    if (!order) return { ok: false, error: 'Order not found.' };

    const existing = (order.shippingAddress || {}).invoice;
    if (existing && existing.status === 'CREATED') return { ok: true, skipped: true, invoice: existing };
    if (existing && existing.status === 'FAILED' && !force) return { ok: false, skipped: true, invoice: existing };

    const payload = buildInvoicePayload(order);
    const res = await fetch(EBILL_API_URL, {
      method: 'POST',
      headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });

    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }

    if (!res.ok) {
      const message = (body && (body.message || body.error)) || `eBill returned HTTP ${res.status}`;
      const invoice = { status: 'FAILED', error: String(message).slice(0, 300), httpStatus: res.status, at: new Date().toISOString() };
      await saveInvoiceState(order.id, invoice);
      console.error(`eBill invoice failed for order ${order.id}:`, res.status, text.slice(0, 500));
      return { ok: false, invoice, error: invoice.error };
    }

    const invoice = { status: 'CREATED', ...summariseResponse(body), at: new Date().toISOString() };
    await saveInvoiceState(order.id, invoice);
    console.log(`eBill invoice created for order ${order.id}:`, invoice.invoiceNumber || invoice.invoiceId || 'ok');
    return { ok: true, invoice };
  } catch (err) {
    console.error('eBill invoice error:', err);
    try {
      const orderId = typeof orderOrId === 'string' ? orderOrId : orderOrId.id;
      await saveInvoiceState(orderId, { status: 'FAILED', error: String(err.message || err).slice(0, 300), at: new Date().toISOString() });
    } catch { /* ignore */ }
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = { createInvoiceForOrder, buildInvoicePayload, stateCodeFor };
