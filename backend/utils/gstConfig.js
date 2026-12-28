/**
 * Seller details and GST rates used on invoices.
 *
 * ⚠️ Confirm the HSN codes and rates below with your CA. Prices on the site
 * are GST-inclusive, so the invoice works the tax backwards out of them.
 */
module.exports = {
  seller: {
    legalName: 'MantraAQ Industries Private Limited',
    brand: 'MantraAQ',
    gstin: '10AAUCM1104E1Z2',
    stateCode: '10',
    stateName: 'Bihar',
    address: process.env.INVOICE_SELLER_ADDRESS || 'Begusarai, Bihar, India',
    email: 'hello@mantraaq.com',
    phone: '+91 82838 16755',
    fssai: '20426155000003',
  },

  // Invoice number looks like MAQ/26-27/0001 (restarts every 1 April).
  invoicePrefix: process.env.INVOICE_PREFIX || 'MAQ',

  // First rule whose word appears in the product name wins.
  products: [
    { match: ['pasta', 'macaroni', 'fusilli', 'vermicel'], hsn: '1902', rate: 5 },
    { match: ['atta', 'flour'], hsn: '1106', rate: 5 },
    { match: ['snack', 'namkeen', 'chips'], hsn: '2106', rate: 5 },
    { match: ['glowaq', 'drink', 'wellness'], hsn: '2106', rate: 5 },
    // Fresh singhara: nil GST. Dry singhara: 5%, tariff 0813 40 20
    // "singoda whole (water nut)" (Notification 9/2025-CT(Rate)).
    { match: ['fresh singhara', 'fresh water chestnut'], hsn: '0802', rate: 0 },
    { match: ['dry singhara', 'dried singhara', 'singhara'], hsn: '0813', rate: 5 },
  ],
  defaultProduct: { hsn: '2106', rate: 5 },

  // Shipping / COD fee lines. They follow the highest product rate in the
  // order (GST on delivery charges follows the main goods).
  chargesSac: '996812',
};
