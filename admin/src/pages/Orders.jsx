import React, { useState, useEffect } from 'react';
import { API_BASE } from '../context/AuthContext';
import { 
  ShoppingBag, 
  Search, 
  MapPin, 
  Phone, 
  Mail, 
  Truck, 
  CheckCircle, 
  Eye, 
  XCircle,
  Clock,
  X,
  CreditCard,
  ExternalLink,
  FileText,
  Download
} from 'lucide-react';

// Courier partners for dispatch. The last one used becomes the default.
const CARRIERS = [
  'India Post (Speed Post)',
  'Amazon Shipping',
  'Delhivery',
  'DTDC',
  'Blue Dart Express',
  'Shiprocket',
  'Xpressbees',
  'Other',
];

export default function Orders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exportMonth, setExportMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [activeTab, setActiveTab] = useState('ALL');
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [trackingInputs, setTrackingInputs] = useState({});
  const [carrierInputs, setCarrierInputs] = useState({});
  const [customCarrierInputs, setCustomCarrierInputs] = useState({});
  const [customUrlInputs, setCustomUrlInputs] = useState({});
  const [defaultCarrier, setDefaultCarrier] = useState(() => {
    try { return localStorage.getItem('maq_last_carrier') || CARRIERS[0]; } catch { return CARRIERS[0]; }
  });
  const [actionLoading, setActionLoading] = useState({});

  // Edit Address Modal State
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [editAddressOrderId, setEditAddressOrderId] = useState(null);
  const [editAddressData, setEditAddressData] = useState({
    name: '',
    email: '',
    phone: '',
    street: '',
    city: '',
    state: '',
    postalCode: ''
  });

  const handleEditAddressClick = (orderId, address) => {
    setEditAddressOrderId(orderId);
    setEditAddressData({
      name: address?.name || '',
      email: address?.email || '',
      phone: address?.phone || '',
      street: address?.street || '',
      city: address?.city || '',
      state: address?.state || '',
      postalCode: address?.postalCode || '',
    });
    setIsEditingAddress(true);
  };

  const handleSaveAddress = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_BASE}/admin/orders/${editAddressOrderId}/address`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(editAddressData)
      });
      const data = await res.json();
      if (data.success) {
        setOrders(orders.map(o => o.id === editAddressOrderId ? { ...o, shippingAddress: data.data.shippingAddress } : o));
        setIsEditingAddress(false);
        alert('Delivery location updated successfully!');
      } else {
        alert(data.message || 'Failed to update address.');
      }
    } catch (err) {
      console.error('Update address error:', err);
      alert('Failed to connect to server.');
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [activeTab]);

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const url = activeTab === 'ALL' 
        ? `${API_BASE}/admin/orders`
        : `${API_BASE}/admin/orders?status=${activeTab}`;
        
      const res = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await res.json();
      if (data.success) {
        setOrders(data.data);
      }
    } catch (err) {
      console.error('Fetch orders error:', err);
    } finally {
      setLoading(false);
    }
  };

  const toggleExpand = (id) => {
    if (expandedOrderId === id) {
      setExpandedOrderId(null);
    } else {
      setExpandedOrderId(id);
      fetchOrderDetails(id);
    }
  };

  const fetchOrderDetails = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/admin/orders/${id}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await res.json();
      if (data.success) {
        setOrders(orders.map(o => o.id === id ? data.data : o));
      }
    } catch (err) {
      console.error('Error fetching order details:', err);
    }
  };

  const getCarrierFieldLabel = (carrier) => {
    const c = (carrier || '').toLowerCase();
    if (c.includes('bluedart') || c.includes('blue dart')) return 'Waybill Number';
    if (c.includes('dtdc') || c.includes('india post') || c.includes('speed post')) return 'Consignment Number';
    if (c.includes('amazon')) return 'Tracking ID';
    return 'Tracking Number';
  };

  // Same rules as backend/utils/carriers.js. Null when the courier has no link that takes the number.
  const getAutoTrackingLink = (carrier, awb) => {
    const clean = encodeURIComponent((awb || '').trim());
    if (!clean) return null;
    const c = (carrier || '').toLowerCase();
    if (c.includes('amazon')) return `https://track.amazon.in/tracking/${clean}`;
    if (c.includes('delhivery')) return `https://www.delhivery.com/track/package/${clean}`;
    if (c.includes('bluedart') || c.includes('blue dart')) return `https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo=${clean}`;
    if (c.includes('shiprocket')) return `https://shiprocket.co/tracking/${clean}`;
    if (c.includes('xpressbees')) return `https://www.xpressbees.com/shipment/tracking?awbNo=${clean}`;
    if (c.includes('shadowfax')) return `https://tracker.shadowfax.in/#/track/${clean}`;
    return null;
  };

  const getOrderTrackingLink = (order) =>
    order.shippingAddress?.trackingUrl || getAutoTrackingLink(order.trackingCarrier, order.trackingNumber);

  const carrierFor = (id) => carrierInputs[id] || defaultCarrier;

  const handleDispatch = async (id) => {
    const trackingNumber = (trackingInputs[id] || '').trim();
    if (!trackingNumber) return alert('Please enter a tracking / waybill number.');

    const selectedCarrier = carrierFor(id);
    const trackingCarrier = selectedCarrier === 'Other' 
      ? (customCarrierInputs[id]?.trim() || 'Courier Delivery')
      : selectedCarrier;
    let customTrackingUrl = (customUrlInputs[id] || '').trim();
    if (customTrackingUrl && !customTrackingUrl.startsWith('http://') && !customTrackingUrl.startsWith('https://')) {
      customTrackingUrl = 'https://' + customTrackingUrl;
    }

    setActionLoading({ ...actionLoading, [id]: true });
    try {
      const res = await fetch(`${API_BASE}/admin/orders/${id}/dispatch`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ 
          trackingNumber,
          trackingCarrier,
          trackingUrl: customTrackingUrl
        }),
      });
      const data = await res.json();
      if (data.success) {
        try { localStorage.setItem('maq_last_carrier', selectedCarrier); } catch { /* storage blocked */ }
        setDefaultCarrier(selectedCarrier);
        alert(`Order marked as dispatched via ${trackingCarrier}! Customer tracking email sent.`);
        fetchOrders();
      } else {
        alert(data.message);
      }
    } catch (err) {
      console.error('Error dispatching order:', err);
      alert('Failed to connect to server.');
    } finally {
      setActionLoading({ ...actionLoading, [id]: false });
    }
  };

  // GST invoices are made by the backend: at payment (online) or dispatch (COD).
  const handleCreateInvoice = async (id) => {
    setActionLoading({ ...actionLoading, [id]: true });
    try {
      const res = await fetch(`${API_BASE}/admin/orders/${id}/invoice`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` },
      });
      const data = await res.json();
      alert(data.success ? data.message : `Invoice failed: ${data.message}`);
      fetchOrders();
    } catch (err) {
      console.error('Error creating invoice:', err);
      alert('Failed to connect to server.');
    } finally {
      setActionLoading({ ...actionLoading, [id]: false });
    }
  };

  // Downloads need the login token, so fetch the file and save it from memory.
  const downloadFile = async (url, fallbackName) => {
    try {
      const res = await fetch(url, { headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` } });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return alert(data.message || 'Download failed.');
      }
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || fallbackName;
      const blobUrl = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (err) {
      console.error('Download error:', err);
      alert('Failed to connect to server.');
    }
  };

  const renderInvoiceRow = (order) => {
    const isCod = order.paymentId?.toLowerCase().startsWith('cod') || order.shippingAddress?.paymentMethod === 'COD';
    const eligible = ['PAID', 'DISPATCHED', 'DELIVERED'].includes(order.status) || (order.status === 'PENDING' && isCod);
    const inv = order.shippingAddress?.gstInvoice;
    if (!eligible && !inv) return null;
    return (
      <div className="flex items-center gap-2 text-slate-600 text-xs flex-wrap">
        <FileText className="w-3.5 h-3.5 text-slate-400" />
        <span className="font-semibold">GST Invoice:</span>
        {inv?.number ? (
          <button
            type="button"
            onClick={() => downloadFile(`${API_BASE}/admin/orders/${order.id}/invoice.pdf`, 'invoice.pdf')}
            className="text-maroon-700 font-semibold hover:underline inline-flex items-center gap-1"
          >
            {inv.number} <Download className="w-3 h-3" />
          </button>
        ) : (
          <>
            <span className="text-slate-400">{isCod && order.status === 'PENDING' ? 'On dispatch' : 'Not yet'}</span>
            <button
              type="button"
              onClick={() => handleCreateInvoice(order.id)}
              disabled={actionLoading[order.id]}
              className="text-[11px] text-maroon-700 hover:text-maroon-600 font-bold hover:underline"
            >
              Create now
            </button>
          </>
        )}
      </div>
    );
  };

  const handleDeliver = async (id) => {
    if (!window.confirm('Mark this order as delivered?')) return;

    setActionLoading({ ...actionLoading, [id]: true });
    try {
      const res = await fetch(`${API_BASE}/admin/orders/${id}/deliver`, {
        method: 'PUT',
        headers: { 
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
      });
      const data = await res.json();
      if (data.success) {
        alert('Order status updated to Delivered.');
        fetchOrders();
      } else {
        alert(data.message);
      }
    } catch (err) {
      console.error('Error delivering order:', err);
    } finally {
      setActionLoading({ ...actionLoading, [id]: false });
    }
  };

  const handleCancel = async (id) => {
    if (!window.confirm('Are you sure you want to cancel and refund this order? This will restore stock inventory and initiate payment refund (if online payment).')) return;

    setActionLoading({ ...actionLoading, [id]: true });
    try {
      const res = await fetch(`${API_BASE}/admin/orders/${id}/cancel`, {
        method: 'PUT',
        headers: { 
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || 'Order cancelled successfully.');
        fetchOrders();
      } else {
        alert(data.message);
      }
    } catch (err) {
      console.error('Error cancelling order:', err);
    } finally {
      setActionLoading({ ...actionLoading, [id]: false });
    }
  };

  return (
    <div className="flex-1 bg-slate-50 min-h-screen p-4 md:p-8 text-slate-800">
      {/* Header */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 m-0">Orders Fulfillments</h1>
          <p className="text-sm text-slate-500 mt-1">Track payments, shipping updates, and customer shipments.</p>
        </div>
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg p-2">
          <span className="text-xs font-semibold text-slate-500 pl-1">GST sales export</span>
          <input
            type="month"
            value={exportMonth}
            onChange={(e) => setExportMonth(e.target.value)}
            className="text-sm border border-slate-200 rounded px-2 py-1"
          />
          <button
            type="button"
            onClick={() => downloadFile(`${API_BASE}/admin/invoices/export?month=${exportMonth}`, `gst-sales-${exportMonth}.csv`)}
            className="bg-maroon-700 hover:bg-maroon-600 text-white text-xs font-semibold px-3 py-1.5 rounded inline-flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Download CSV
          </button>
        </div>
      </div>

      {/* Tabs Menu */}
      <div className="flex border-b border-slate-200 mb-6 gap-2">
        {['ALL', 'PENDING', 'PAID', 'DISPATCHED', 'DELIVERED', 'CANCELLED', 'REFUNDED'].map((tab) => (
          <button
            key={tab}
            onClick={() => { setActiveTab(tab); setExpandedOrderId(null); }}
            className={`py-3 px-4 text-sm font-semibold transition-all border-b-2 ${
              activeTab === tab 
                ? 'border-maroon-700 text-maroon-700'
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Orders Grid/Table */}
      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="w-10 h-10 border-4 border-maroon-700 border-t-transparent rounded-full animate-spin"></div>
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-12 text-center text-slate-400">
          <ShoppingBag className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p className="font-semibold text-slate-600">No Orders Found</p>
          <p className="text-sm mt-1">Orders with status "{activeTab.toLowerCase()}" are empty.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const isExpanded = expandedOrderId === order.id;
            return (
              <div key={order.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden transition-all duration-300">
                {/* Collapsed Header Summary */}
                <div 
                  onClick={() => toggleExpand(order.id)}
                  className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/50 transition-colors"
                >
                  <div className="flex items-center gap-4">
                    <div className="font-mono text-sm font-bold text-slate-900">
                      #{order.id.slice(0, 8)}
                    </div>
                    <div className="text-xs text-slate-400">
                      {new Date(order.createdAt).toLocaleString()}
                    </div>
                  </div>

                  <div className="flex flex-col md:flex-row md:items-center gap-6">
                    <div className="text-sm">
                      <span className="text-slate-400">Buyer:</span>{' '}
                      <span className="font-semibold text-slate-700">
                        {order.shippingAddress?.name || order.user?.email || 'Guest User'}
                      </span>
                    </div>

                    <div className="text-sm font-bold text-slate-950">
                      ₹{order.totalAmount.toFixed(0)}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold capitalize ${
                        order.status === 'PAID' ? 'bg-leaf-100 text-leaf-800' :
                        order.status === 'DISPATCHED' ? 'bg-blue-100 text-blue-800' :
                        order.status === 'DELIVERED' ? 'bg-purple-100 text-purple-800' :
                        order.status === 'CANCELLED' ? 'bg-rose-100 text-rose-800' :
                        'bg-amber-100 text-amber-800'
                      }`}>
                        {(order.status === 'PAID' || order.status === 'PENDING') && <Clock className="w-3 h-3" />}
                        {order.status === 'DISPATCHED' && <Truck className="w-3 h-3" />}
                        {order.status === 'DELIVERED' && <CheckCircle className="w-3 h-3" />}
                        {order.status.toLowerCase()}
                      </span>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold tracking-wider ${
                        (order.paymentId?.toLowerCase().startsWith('cod') || order.shippingAddress?.paymentMethod === 'COD')
                          ? 'bg-slate-100 text-slate-700 border border-slate-200'
                          : 'bg-blue-50 text-blue-700 border border-blue-100'
                      }`}>
                        {(order.paymentId?.toLowerCase().startsWith('cod') || order.shippingAddress?.paymentMethod === 'COD') ? 'COD' : 'ONLINE'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Expanded Details Section */}
                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/30 p-6 grid grid-cols-1 lg:grid-cols-3 gap-8">
                    {/* Items column */}
                    <div className="bg-white p-5 rounded-xl border border-slate-100 shadow-sm col-span-2">
                      <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3 mb-4">
                        Items Purchased
                      </h3>
                      {order.orderLineItems ? (
                        <div className="space-y-3">
                          {order.orderLineItems.map((item) => (
                            <div key={item.id} className="flex justify-between items-center py-2 border-b border-slate-50 last:border-0 text-sm">
                              <div>
                                <p className="font-semibold text-slate-800">
                                  {item.variant?.product?.name || 'Loading Product...'}
                                </p>
                                <p className="text-xs text-slate-400 mt-0.5">
                                  Variant: {item.variant?.title || 'N/A'} | SKU: {item.variant?.sku || 'N/A'}
                                </p>
                              </div>
                              <div className="text-right">
                                <p className="font-semibold text-slate-900">₹{item.priceAtPurchase.toFixed(0)}</p>
                                <p className="text-xs text-slate-400">Qty: {item.quantity}</p>
                              </div>
                            </div>
                          ))}
                          <div className="pt-3 mt-1 border-t border-slate-100 space-y-1 text-sm">
                            <div className="flex justify-between text-slate-500">
                              <span>Subtotal</span>
                              <span>₹{Number(order.shippingAddress?.subtotal ?? order.orderLineItems.reduce((sum, item) => sum + item.priceAtPurchase * item.quantity, 0)).toFixed(0)}</span>
                            </div>
                            {order.discountAmount > 0 && (
                              <div className="flex justify-between text-leaf-800">
                                <span>Coupon ({order.couponCode || 'PROMO'})</span>
                                <span>-₹{order.discountAmount.toFixed(0)}</span>
                              </div>
                            )}
                            <div className="flex justify-between text-slate-500">
                              <span>Delivery</span>
                              <span>{Number(order.shippingAddress?.shippingCharge || 0) > 0 ? `₹${Number(order.shippingAddress.shippingCharge).toFixed(0)}` : 'Free'}</span>
                            </div>
                            {Number(order.shippingAddress?.codFee || 0) > 0 && (
                              <div className="flex justify-between text-slate-500">
                                <span>COD fee</span>
                                <span>₹{Number(order.shippingAddress.codFee).toFixed(0)}</span>
                              </div>
                            )}
                            <div className="flex justify-between font-bold text-slate-950 pt-1">
                              <span>Total paid</span>
                              <span>₹{order.totalAmount.toFixed(0)}</span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="animate-pulse space-y-2 py-4">
                          <div className="h-4 bg-slate-100 rounded w-3/4"></div>
                          <div className="h-4 bg-slate-100 rounded w-1/2"></div>
                        </div>
                      )}
                    </div>

                    {/* Shipping Address and Dispatch Form */}
                    <div className="space-y-6">
                      {/* Shipping Address Box */}
                      <div className="bg-white p-5 rounded-xl border border-slate-100 shadow-sm text-sm space-y-3">
                        <h3 className="font-bold text-slate-900 border-b border-slate-100 pb-3 mb-2 flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <MapPin className="w-4 h-4 text-slate-400" /> Delivery Address
                          </span>
                          {(order.status === 'PAID' || order.status === 'PENDING') && (
                            <button
                              type="button"
                              onClick={() => handleEditAddressClick(order.id, order.shippingAddress)}
                              className="text-[11px] text-maroon-700 hover:text-maroon-600 font-bold hover:underline"
                            >
                              Edit Location
                            </button>
                          )}
                        </h3>
                        <div>
                          <p className="font-semibold text-slate-800">{order.shippingAddress?.name}</p>
                          <p className="text-slate-600 mt-1">
                            {order.shippingAddress?.street}, {order.shippingAddress?.city}
                          </p>
                          <p className="text-slate-600">
                            {order.shippingAddress?.state} - {order.shippingAddress?.postalCode}
                          </p>
                        </div>
                        <div className="pt-2 border-t border-slate-50 space-y-1.5">
                          <div className="flex items-center gap-2 text-slate-500 text-xs">
                            <Phone className="w-3.5 h-3.5" />
                            <span>{order.shippingAddress?.phone}</span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-500 text-xs">
                            <Mail className="w-3.5 h-3.5" />
                            <span className="truncate">{order.shippingAddress?.email}</span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-600 text-xs pt-1.5 border-t border-slate-50">
                            <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                            <span className="font-semibold">Payment:</span>
                            <span>
                              {(order.paymentId?.toLowerCase().startsWith('cod') || order.shippingAddress?.paymentMethod === 'COD') 
                                ? 'Cash on Delivery (COD)' 
                                : `Online (${order.paymentId || 'PayU'})`}
                            </span>
                          </div>
                          {renderInvoiceRow(order)}
                        </div>
                      </div>

                      {/* Dispatch Actions Box */}
                      <div className="bg-white p-5 rounded-xl border border-slate-100 shadow-sm space-y-4">
                        <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">
                          Fulfillment Action
                        </h3>

                        {(order.status === 'PAID' || (order.status === 'PENDING' && (order.paymentId?.toLowerCase().startsWith('cod') || order.shippingAddress?.paymentMethod === 'COD'))) && (
                          <div className="space-y-3.5">
                            <div>
                              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                                Courier Partner
                              </label>
                              <select
                                value={carrierFor(order.id)}
                                onChange={(e) => setCarrierInputs({ ...carrierInputs, [order.id]: e.target.value })}
                                className="w-full bg-slate-50 border border-slate-200 rounded-lg py-2 px-3 text-slate-800 text-sm focus:outline-none focus:border-maroon-600 font-medium"
                              >
                                {CARRIERS.map((c) => (
                                  <option key={c} value={c}>{c === 'Other' ? 'Other Courier' : c}</option>
                                ))}
                              </select>
                            </div>

                            {carrierInputs[order.id] === 'Other' && (
                              <div>
                                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                                  Courier Name
                                </label>
                                <input
                                  type="text"
                                  value={customCarrierInputs[order.id] || ''}
                                  onChange={(e) => setCustomCarrierInputs({ ...customCarrierInputs, [order.id]: e.target.value })}
                                  placeholder="e.g. Professional Couriers"
                                  className="w-full bg-slate-50 border border-slate-200 rounded-lg py-2 px-3 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-maroon-600 text-sm"
                                />
                              </div>
                            )}

                            <div>
                              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                                {getCarrierFieldLabel(carrierFor(order.id))}
                              </label>
                              <input
                                type="text"
                                value={trackingInputs[order.id] || ''}
                                onChange={(e) => setTrackingInputs({ ...trackingInputs, [order.id]: e.target.value })}
                                placeholder={`Enter ${getCarrierFieldLabel(carrierFor(order.id)).toLowerCase()}`}
                                className="w-full bg-slate-50 border border-slate-200 rounded-lg py-2 px-3 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-maroon-600 text-sm font-mono font-medium"
                              />
                            </div>

                            <div>
                              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                                Tracking Link <span className="text-slate-400 normal-case font-normal">(paste from courier)</span>
                              </label>
                              <input
                                type="text"
                                value={customUrlInputs[order.id] || ''}
                                onChange={(e) => setCustomUrlInputs({ ...customUrlInputs, [order.id]: e.target.value })}
                                placeholder="https://..."
                                className="w-full bg-slate-50 border border-slate-200 rounded-lg py-1.5 px-3 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-maroon-600 text-xs"
                              />
                              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                                {(customUrlInputs[order.id] || '').trim()
                                  ? 'The customer gets this exact link.'
                                  : getAutoTrackingLink(carrierFor(order.id), trackingInputs[order.id] || 'x')
                                    ? `Leave empty to use the ${carrierFor(order.id) === 'Other' ? 'courier' : carrierFor(order.id)} link built from the number, or paste your own.`
                                    : 'Paste the tracking link so the customer gets a Track button. Without it they get the number only.'}
                              </p>
                            </div>

                            <div className="bg-maroon-50/60 border border-maroon-100/80 rounded-lg p-2.5 text-[11px] text-maroon-800 leading-relaxed">
                              The customer receives a premium dispatch email with direct courier tracking links and portal instructions. No tentative delivery dates are displayed.
                            </div>

                            <button
                              onClick={() => handleDispatch(order.id)}
                              disabled={actionLoading[order.id]}
                              className="w-full bg-maroon-700 hover:bg-maroon-600 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors shadow-sm flex items-center justify-center gap-1.5"
                            >
                              <Truck className="w-4 h-4" />
                              {actionLoading[order.id] ? 'Dispatching...' : 'Dispatch Shipment'}
                            </button>
                          </div>
                        )}

                        {order.status === 'DISPATCHED' && (
                          <div className="space-y-3">
                            <div className="bg-slate-50 p-3.5 rounded-lg border border-slate-100 text-xs text-slate-600 space-y-1.5">
                              <p className="flex justify-between items-center">
                                <strong>Status:</strong> 
                                <span className="text-blue-700 bg-blue-50 font-semibold px-2 py-0.5 rounded">Shipped</span>
                              </p>
                              <p><strong>Carrier:</strong> {order.trackingCarrier || 'Courier'}</p>
                              <p><strong>Tracking / Waybill:</strong> <span className="font-mono font-bold text-slate-800">{order.trackingNumber}</span></p>
                              {getOrderTrackingLink(order) && (
                                <p className="pt-1 border-t border-slate-200/60 mt-1.5">
                                  <a
                                    href={getOrderTrackingLink(order)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-maroon-700 hover:text-maroon-600 font-semibold inline-flex items-center gap-1 hover:underline"
                                  >
                                    Track on {order.trackingCarrier || 'Courier'} <ExternalLink className="w-3 h-3" />
                                  </a>
                                </p>
                              )}
                            </div>
                            <button
                              onClick={() => handleDeliver(order.id)}
                              disabled={actionLoading[order.id]}
                              className="w-full bg-maroon-700 hover:bg-maroon-600 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors shadow-sm flex items-center justify-center gap-1"
                            >
                              <CheckCircle className="w-4 h-4" />
                              {actionLoading[order.id] ? 'Updating...' : 'Mark Delivered'}
                            </button>
                          </div>
                        )}

                        {order.status === 'DELIVERED' && (
                          <div className="flex items-center gap-2 text-leaf-700 bg-leaf-50 border border-leaf-200 p-3 rounded-lg text-sm">
                            <CheckCircle className="w-5 h-5 flex-shrink-0" />
                            <span className="font-semibold">Fulfillment Completed</span>
                          </div>
                        )}

                        {order.status === 'CANCELLED' && (
                          <div className="flex items-center gap-2 text-rose-600 bg-rose-50 border border-rose-100 p-3 rounded-lg text-sm">
                            <XCircle className="w-5 h-5 flex-shrink-0" />
                            <span className="font-semibold">Order Cancelled</span>
                          </div>
                        )}

                        {(['PAID', 'DISPATCHED', 'DELIVERED'].includes(order.status) || (order.status === 'PENDING' && order.paymentId?.toLowerCase().startsWith('cod'))) && (
                          <div className="mt-4 pt-3 border-t border-slate-100">
                            <button
                              onClick={() => handleCancel(order.id)}
                              disabled={actionLoading[order.id]}
                              className="w-full bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 hover:border-rose-300 font-semibold py-2 px-3 rounded-lg text-xs transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {actionLoading[order.id] ? 'Cancelling...' : 'Cancel & Refund Order'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Address Modal */}
      {isEditingAddress && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-100 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col">
            <div className="p-6 border-b border-slate-150 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Edit Delivery Address</h2>
              <button 
                type="button"
                onClick={() => setIsEditingAddress(false)}
                className="p-1.5 hover:bg-slate-100 rounded-full text-slate-400 hover:text-slate-600 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAddress} className="p-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Recipient Name</label>
                  <input
                    type="text"
                    value={editAddressData.name}
                    onChange={(e) => setEditAddressData({ ...editAddressData, name: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Phone Number</label>
                  <input
                    type="text"
                    value={editAddressData.phone}
                    onChange={(e) => setEditAddressData({ ...editAddressData, phone: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Email Address</label>
                <input
                  type="email"
                  value={editAddressData.email}
                  onChange={(e) => setEditAddressData({ ...editAddressData, email: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Street Address</label>
                <input
                  type="text"
                  value={editAddressData.street}
                  onChange={(e) => setEditAddressData({ ...editAddressData, street: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                  required
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">City</label>
                  <input
                    type="text"
                    value={editAddressData.city}
                    onChange={(e) => setEditAddressData({ ...editAddressData, city: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">State</label>
                  <input
                    type="text"
                    value={editAddressData.state}
                    onChange={(e) => setEditAddressData({ ...editAddressData, state: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">PIN Code</label>
                  <input
                    type="text"
                    value={editAddressData.postalCode}
                    onChange={(e) => setEditAddressData({ ...editAddressData, postalCode: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:border-maroon-600"
                    required
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsEditingAddress(false)}
                  className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 font-semibold px-4 py-2 rounded-lg text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="bg-maroon-700 hover:bg-maroon-600 text-white font-semibold px-4 py-2 rounded-lg text-xs shadow-sm"
                >
                  Save Address
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
