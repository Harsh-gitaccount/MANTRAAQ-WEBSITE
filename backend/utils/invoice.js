/**
 * GST invoices made by the website itself (no outside service).
 *
 * - Online orders get an invoice when PayU confirms payment.
 * - COD orders get one when they are dispatched.
 * - Numbers run MAQ/26-27/0001, 0002 … and restart every financial year.
 * - The invoice (number, date, tax lines) is frozen on the order inside
 *   shippingAddress.gstInvoice, so no database change is needed and the PDF
 *   can be rebuilt identically at any time.
 */
const PDFDocument = require('pdfkit');
const prisma = require('../config/db');
const config = require('./gstConfig');

const LOCK_KEY = 784512; // Postgres advisory lock id for invoice numbering

// ─── Helpers ─────────────────────────────────────────────────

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
  if (!stateName) return null;
  return GST_STATE_CODES[String(stateName).trim().toLowerCase().replace(/\s+/g, ' ')] || null;
}

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = (n) => r2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Date parts in India time. */
function istParts(date) {
  const d = new Date(new Date(date).getTime() + 5.5 * 3600 * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

/** Financial year label, e.g. "26-27" for 1 Apr 2026 – 31 Mar 2027. */
function financialYear(date) {
  const { y, m } = istParts(date);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

function formatDate(iso) {
  const { y, m, d } = istParts(iso);
  return `${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}-${y}`;
}

function productTax(name) {
  const n = String(name || '').toLowerCase();
  const rule = config.products.find((p) => p.match.some((w) => n.includes(w)));
  return rule ? { hsn: rule.hsn, rate: rule.rate } : { ...config.defaultProduct };
}

function isCodOrder(order) {
  const addr = order.shippingAddress || {};
  return addr.paymentMethod === 'COD' || (order.paymentId || '').startsWith('cod');
}

function isEligible(order) {
  if (['PAID', 'DISPATCHED', 'DELIVERED'].includes(order.status)) return true;
  return order.status === 'PENDING' && isCodOrder(order) && !!order.paymentId;
}

// Indian-style amount in words (rupees and paise).
function inWords(amount) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
    'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
  const three = (n) => {
    const h = Math.floor(n / 100);
    const rest = n % 100;
    return [h ? `${ones[h]} Hundred` : '', rest ? two(rest) : ''].filter(Boolean).join(' ');
  };
  const whole = (n) => {
    if (n === 0) return 'Zero';
    const parts = [];
    const crore = Math.floor(n / 1e7); n %= 1e7;
    const lakh = Math.floor(n / 1e5); n %= 1e5;
    const thousand = Math.floor(n / 1e3); n %= 1e3;
    if (crore) parts.push(`${whole(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (thousand) parts.push(`${two(thousand)} Thousand`);
    if (n) parts.push(three(n));
    return parts.join(' ');
  };
  const rupees = Math.floor(r2(amount));
  const paise = Math.round((r2(amount) - rupees) * 100);
  return `Rupees ${whole(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

// ─── Invoice maths ───────────────────────────────────────────

/**
 * Work out every invoice line from the order. Site prices include GST,
 * so taxable value = price ÷ (1 + rate). A coupon is spread over the
 * products in proportion to their value.
 */
function computeInvoice(order) {
  const addr = order.shippingAddress || {};
  const buyerStateCode = stateCodeFor(addr.state);
  const intraState = buyerStateCode === config.seller.stateCode;

  const items = order.orderLineItems || [];
  const subtotal = items.reduce((s, li) => s + li.priceAtPurchase * li.quantity, 0);
  const discount = Math.min(Number(order.discountAmount) || 0, subtotal);
  const keep = subtotal > 0 ? (subtotal - discount) / subtotal : 1;

  const lines = items.map((li) => {
    const { hsn, rate } = productTax(li.productName);
    const gross = r2(li.priceAtPurchase * li.quantity * keep);
    return {
      description: [li.productName, li.variantTitle].filter(Boolean).join(' - ') || 'Product',
      hsn, rate, qty: li.quantity, gross,
    };
  });

  const topRate = lines.reduce((m, l) => Math.max(m, l.rate), 0);
  const shipping = Number(addr.shippingCharge) || 0;
  const codFee = Number(addr.codFee) || 0;
  if (shipping > 0) lines.push({ description: 'Shipping charges', hsn: config.chargesSac, rate: topRate, qty: 1, gross: r2(shipping) });
  if (codFee > 0) lines.push({ description: 'COD charges', hsn: config.chargesSac, rate: topRate, qty: 1, gross: r2(codFee) });

  for (const l of lines) {
    l.taxable = r2(l.gross / (1 + l.rate / 100));
    const tax = r2(l.gross - l.taxable);
    if (intraState) {
      l.cgst = r2(tax / 2);
      l.sgst = r2(tax - l.cgst);
      l.igst = 0;
    } else {
      l.cgst = 0; l.sgst = 0; l.igst = tax;
    }
  }

  const sum = (k) => r2(lines.reduce((s, l) => s + l[k], 0));
  const totals = {
    taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), gross: sum('gross'),
  };
  // Match the amount the customer actually paid, to the paisa. A gap bigger
  // than a rupee means the order data is off, so don't hide it as round-off.
  const diff = r2(Number(order.totalAmount) - totals.gross);
  if (Math.abs(diff) <= 1) {
    totals.roundOff = diff;
    totals.total = r2(Number(order.totalAmount));
  } else {
    console.warn(`Invoice total ${totals.gross} differs from order ${order.id} total ${order.totalAmount}`);
    totals.roundOff = 0;
    totals.total = totals.gross;
  }

  return {
    intraState,
    placeOfSupply: { state: addr.state || '', code: buyerStateCode },
    buyer: {
      name: addr.name || 'Customer',
      street: addr.street || '',
      city: addr.city || '',
      state: addr.state || '',
      postalCode: addr.postalCode ? String(addr.postalCode) : '',
      phone: addr.phone || '',
      email: addr.email || '',
    },
    payment: isCodOrder(order)
      ? { method: 'Cash on Delivery' }
      : { method: 'Online (PayU)', reference: order.paymentId || order.payuTxnId },
    lines,
    totals,
  };
}

// ─── Create / number an invoice ──────────────────────────────

/**
 * Give the order its GST invoice (once). Never throws: a failure must not
 * break checkout or dispatch. Returns { ok, created, invoice?, error? }.
 */
async function createInvoiceForOrder(orderId, { sendEmail = true } = {}) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      // One invoice number at a time across the whole site.
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(${LOCK_KEY})`;

      const order = await tx.order.findUnique({ where: { id: orderId }, include: { orderLineItems: true } });
      if (!order) return { ok: false, error: 'Order not found.' };
      const existing = (order.shippingAddress || {}).gstInvoice;
      if (existing && existing.number) return { ok: true, created: false, invoice: existing, order };
      if (!isEligible(order)) return { ok: false, error: `Order is ${order.status}; only paid or confirmed COD orders get an invoice.` };

      const now = new Date();
      const fy = financialYear(now);
      const rows = await tx.$queryRaw`
        SELECT COALESCE(MAX(("shippingAddress"->'gstInvoice'->>'seq')::int), 0) AS max
        FROM "Order" WHERE "shippingAddress"->'gstInvoice'->>'fy' = ${fy}`;
      const seq = Number(rows[0].max) + 1;
      const number = `${config.invoicePrefix}/${fy}/${String(seq).padStart(4, '0')}`;

      const invoice = { number, seq, fy, date: now.toISOString(), ...computeInvoice(order) };
      const shippingAddress = { ...(order.shippingAddress || {}), gstInvoice: invoice };
      const updated = await tx.order.update({
        where: { id: order.id },
        data: { shippingAddress },
        include: { orderLineItems: true },
      });
      return { ok: true, created: true, invoice, order: updated };
    }, { timeout: 15000 });

    if (result.ok && result.created) {
      console.log(`🧾 GST invoice ${result.invoice.number} created for order ${orderId}`);
      if (sendEmail) {
        // Lazy require: mailer is large and this keeps the two modules independent.
        const { sendInvoiceEmail } = require('./mailer');
        buildInvoicePdf(result.order)
          .then((pdf) => sendInvoiceEmail(result.order, pdf))
          .catch((err) => console.error('Invoice email error:', err));
      }
    }
    return { ok: result.ok, created: !!result.created, invoice: result.invoice, error: result.error };
  } catch (err) {
    console.error(`GST invoice error for order ${orderId}:`, err);
    return { ok: false, error: err.message || String(err) };
  }
}

// ─── PDF ─────────────────────────────────────────────────────

function buildInvoicePdf(order) {
  const inv = (order.shippingAddress || {}).gstInvoice;
  if (!inv) return Promise.reject(new Error('Order has no GST invoice yet.'));
  const s = config.seller;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Tax Invoice ${inv.number}`, Author: s.legalName } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const L = 40;
    const W = doc.page.width - 80;
    const maroon = '#7a1f2b';
    const grey = '#555555';

    // Header
    doc.fillColor(maroon).font('Helvetica-Bold').fontSize(20).text(s.brand, L, 40);
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(14).text('TAX INVOICE', L, 44, { width: W, align: 'right' });
    doc.font('Helvetica').fontSize(8).fillColor(grey).text('Original for Recipient', L, 62, { width: W, align: 'right' });

    doc.fillColor('#000').font('Helvetica-Bold').fontSize(9).text(s.legalName, L, 70);
    doc.font('Helvetica').fontSize(8.5).fillColor(grey)
      .text(s.address)
      .text(`GSTIN: ${s.gstin}   |   State: ${s.stateName} (${s.stateCode})`)
      .text(`FSSAI Lic. No: ${s.fssai}`)
      .text(`${s.email}   |   ${s.phone}`);

    // Invoice meta + buyer
    let y = 140;
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor('#dddddd').stroke();
    y += 8;
    const b = inv.buyer;
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(9).text('Bill to / Ship to', L, y);
    doc.font('Helvetica').fontSize(8.5).fillColor('#222')
      .text(b.name, L, y + 13, { width: W / 2 - 10 })
      .text([b.street, b.city].filter(Boolean).join(', '), { width: W / 2 - 10 })
      .text(`${b.state}${b.postalCode ? ` - ${b.postalCode}` : ''}`, { width: W / 2 - 10 })
      .text(b.phone ? `Phone: ${b.phone}` : '', { width: W / 2 - 10 });

    const mx = L + W / 2 + 10;
    const meta = [
      ['Invoice No.', inv.number],
      ['Invoice Date', formatDate(inv.date)],
      ['Order No.', order.id.slice(0, 8).toUpperCase()],
      ['Order Date', formatDate(order.createdAt)],
      ['Place of Supply', `${inv.placeOfSupply.state || '-'}${inv.placeOfSupply.code ? ` (${inv.placeOfSupply.code})` : ''}`],
      ['Payment', inv.payment.method + (inv.payment.reference ? ` - ${inv.payment.reference}` : '')],
    ];
    meta.forEach(([k, v], i) => {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000').text(k, mx, y + i * 13, { width: 80 });
      doc.font('Helvetica').fillColor('#222').text(v, mx + 82, y + i * 13, { width: W / 2 - 92 });
    });

    // Items table
    y += 90;
    const cols = inv.intraState
      ? [['#', 18], ['Item', 150], ['HSN/SAC', 46], ['Qty', 26], ['Taxable', 58], ['GST %', 34], ['CGST', 48], ['SGST', 48], ['Amount', 0]]
      : [['#', 18], ['Item', 178], ['HSN/SAC', 50], ['Qty', 28], ['Taxable', 64], ['GST %', 38], ['IGST', 58], ['Amount', 0]];
    const used = cols.reduce((s2, c) => s2 + c[1], 0);
    cols[cols.length - 1][1] = W - used;

    const drawRow = (cells, yy, bold, fill) => {
      if (fill) doc.rect(L, yy - 4, W, 18).fill(fill);
      let x = L;
      cells.forEach((text, i) => {
        const w = cols[i][1];
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(fill === maroon ? '#fff' : '#111')
          .text(String(text), x + 3, yy, { width: w - 6, align: i >= 3 ? 'right' : 'left' });
        x += w;
      });
    };

    drawRow(cols.map((c) => c[0]), y, true, maroon);
    y += 20;
    inv.lines.forEach((l, i) => {
      const cells = inv.intraState
        ? [i + 1, l.description, l.hsn, l.qty, money(l.taxable), `${l.rate}%`, money(l.cgst), money(l.sgst), money(l.gross)]
        : [i + 1, l.description, l.hsn, l.qty, money(l.taxable), `${l.rate}%`, money(l.igst), money(l.gross)];
      const h = Math.max(14, doc.font('Helvetica').fontSize(8).heightOfString(l.description, { width: cols[1][1] - 6 }) + 4);
      drawRow(cells, y, false, i % 2 ? '#f7f3f1' : null);
      y += h + 4;
    });
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor('#dddddd').stroke();

    // Totals
    y += 10;
    const t = inv.totals;
    const totalsRows = [['Taxable value', t.taxable]];
    if (inv.intraState) { totalsRows.push(['CGST', t.cgst], ['SGST', t.sgst]); } else { totalsRows.push(['IGST', t.igst]); }
    if (t.roundOff) totalsRows.push(['Round off', t.roundOff]);
    const tx = L + W - 200;
    totalsRows.forEach(([k, v]) => {
      doc.font('Helvetica').fontSize(9).fillColor('#222').text(k, tx, y, { width: 110 });
      doc.text(`Rs. ${money(v)}`, tx + 110, y, { width: 90, align: 'right' });
      y += 14;
    });
    doc.rect(tx - 6, y - 2, 206, 20).fill('#f1e7e4');
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#000').text('Total', tx, y + 3, { width: 110 });
    doc.text(`Rs. ${money(t.total)}`, tx + 110, y + 3, { width: 90, align: 'right' });
    y += 28;

    doc.font('Helvetica').fontSize(8.5).fillColor('#222').text(`Amount in words: ${inWords(t.total)}`, L, y, { width: W });
    y += 14;
    doc.fillColor(grey).fontSize(8).text('Prices are inclusive of GST. Tax payable on reverse charge: No.', L, y, { width: W });

    // Footer
    const fy2 = doc.page.height - 140;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#000').text(`For ${s.legalName}`, L, fy2, { width: W, align: 'right' });
    doc.font('Helvetica').fontSize(8).fillColor(grey).text('Authorised Signatory', L, fy2 + 30, { width: W, align: 'right' });
    doc.fontSize(7.5).text('This is a computer-generated invoice and does not need a signature.', L, fy2 + 55, { width: W, align: 'center' });
    doc.text(`Thank you for shopping with ${s.brand}!`, L, fy2 + 67, { width: W, align: 'center' });

    doc.end();
  });
}

// ─── Monthly export for GST filing ───────────────────────────

const csvCell = (v) => {
  const str = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
};

/** One row per invoice line for invoices dated in the given month (YYYY-MM, India time). */
async function exportInvoicesCsv(month) {
  const [y, m] = month.split('-').map(Number);
  // Month boundaries in IST, expressed in UTC.
  const from = new Date(Date.UTC(y, m - 1, 1) - 5.5 * 3600 * 1000);
  const to = new Date(Date.UTC(y, m, 1) - 5.5 * 3600 * 1000);

  const rows = await prisma.$queryRaw`
    SELECT id, status, "shippingAddress" FROM "Order"
    WHERE "shippingAddress"->'gstInvoice'->>'number' IS NOT NULL
      AND ("shippingAddress"->'gstInvoice'->>'date')::timestamptz >= ${from}
      AND ("shippingAddress"->'gstInvoice'->>'date')::timestamptz < ${to}`;

  const header = ['Invoice No', 'Invoice Date', 'Order No', 'Order Status', 'Customer', 'Place of Supply', 'State Code',
    'Item', 'HSN/SAC', 'Qty', 'GST Rate %', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Line Total', 'Invoice Total'];
  const out = [header.join(',')];
  rows
    .map((r) => ({ ...r, inv: r.shippingAddress.gstInvoice }))
    .sort((a, b) => a.inv.seq - b.inv.seq)
    .forEach(({ id, status, inv }) => {
      inv.lines.forEach((l) => {
        out.push([
          inv.number, formatDate(inv.date), id.slice(0, 8).toUpperCase(), status, inv.buyer.name,
          inv.placeOfSupply.state, inv.placeOfSupply.code || '', l.description, l.hsn, l.qty, l.rate,
          l.taxable.toFixed(2), l.cgst.toFixed(2), l.sgst.toFixed(2), l.igst.toFixed(2), l.gross.toFixed(2),
          inv.totals.total.toFixed(2),
        ].map(csvCell).join(','));
      });
    });
  return { csv: out.join('\n') + '\n', count: rows.length };
}

module.exports = {
  createInvoiceForOrder, buildInvoicePdf, exportInvoicesCsv, computeInvoice, financialYear, inWords, stateCodeFor,
};
