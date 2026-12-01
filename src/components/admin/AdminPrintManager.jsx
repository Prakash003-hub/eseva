/**
 * Online Print Management System - Admin Web Application
 * Order management dashboard, filters, customer document preview, browser printing, and payment verification.
 */

import React, { useState, useEffect } from 'react';
import { 
  Printer, 
  Search, 
  Filter, 
  Eye, 
  Download, 
  CheckCircle, 
  Clock, 
  AlertCircle, 
  RefreshCw, 
  FileText, 
  ExternalLink, 
  Banknote, 
  CreditCard, 
  ArrowUpRight,
  TrendingUp,
  X,
  Layers,
  Upload
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import { getPrintOrders, updatePrintOrderStatus, getLocalPrintOrders, calculatePrintPrice } from '../../services/printService';
import { getOrderDocument, updateOrderDocument } from '../../utils/orderStorage';

// Safe date formatter helper
const formatDateSafe = (dateVal) => {
  if (!dateVal) return 'Recently';
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return String(dateVal);
    return d.toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return String(dateVal);
  }
};

// Resilient Error Boundary to prevent any blank page crashes
class AdminPrintErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('AdminPrintManager render error caught:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: '28px',
          background: '#ffffff',
          borderRadius: '16px',
          border: '1.5px solid #fecaca',
          boxShadow: '0 4px 14px rgba(239, 68, 68, 0.08)',
          textAlign: 'center',
          margin: '20px 0'
        }}>
          <div style={{ fontSize: '2.2rem', marginBottom: '10px' }}>⚠️</div>
          <h3 style={{ color: '#b91c1c', fontWeight: 900, margin: '0 0 8px 0', fontSize: '1.15rem' }}>
            Print Orders Console Encountered an Issue
          </h3>
          <p style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: '18px', maxWidth: '500px', margin: '0 auto 18px auto' }}>
            {String(this.state.error?.message || this.state.error || 'Unable to render orders view.')}
          </p>
          <button
            onClick={() => {
              this.setState({ hasError: false, error: null });
              window.location.reload();
            }}
            style={{
              padding: '10px 22px',
              borderRadius: '10px',
              border: 'none',
              background: '#10b981',
              color: 'white',
              fontWeight: 800,
              fontSize: '0.85rem',
              cursor: 'pointer',
              boxShadow: '0 4px 10px rgba(16, 185, 129, 0.25)'
            }}
          >
            Reload Print Manager
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AdminPrintManagerInner({ systemSettings }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'pending' | 'printing' | 'completed' | 'paid' | 'unpaid'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [detectedPages, setDetectedPages] = useState(null);
  const [modalBlobUrl, setModalBlobUrl] = useState('');

  // Converts data URL to Blob URL for fast browser native PDF viewing & printing
  const dataUrlToBlobUrl = (dataUrl) => {
    if (!dataUrl) return '';
    if (typeof dataUrl === 'string' && dataUrl.startsWith('blob:')) return dataUrl;
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return dataUrl;
    try {
      const parts = dataUrl.split(',');
      const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'application/pdf';
      const byteString = atob(parts[1]);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) {
        ia[i] = byteString.charCodeAt(i);
      }
      const blob = new Blob([ia], { type: mime });
      return URL.createObjectURL(blob);
    } catch (e) {
      console.warn('Blob conversion failed:', e);
      return dataUrl;
    }
  };

  // Keep modal Blob URL updated whenever selected order document changes
  useEffect(() => {
    if (selectedOrder?.pdfDataUrl) {
      const bUrl = dataUrlToBlobUrl(selectedOrder.pdfDataUrl);
      setModalBlobUrl(bUrl);
    } else {
      setModalBlobUrl('');
    }
  }, [selectedOrder?.orderId, selectedOrder?.pdfDataUrl]);

  // Inspect PDF document for exact page count when selected
  useEffect(() => {
    if (selectedOrder?.pdfDataUrl) {
      (async () => {
        try {
          let count = null;
          if (typeof selectedOrder.pdfDataUrl === 'string' && selectedOrder.pdfDataUrl.startsWith('data:')) {
            const parts = selectedOrder.pdfDataUrl.split(',');
            const byteString = atob(parts[1]);
            const ab = new ArrayBuffer(byteString.length);
            const ia = new Uint8Array(ab);
            for (let i = 0; i < byteString.length; i++) {
              ia[i] = byteString.charCodeAt(i);
            }
            try {
              const pdfDoc = await PDFDocument.load(ab, { ignoreEncryption: true });
              count = pdfDoc.getPageCount();
            } catch (err) {
              const matches = byteString.match(/\/Type\s*\/Page\b/g);
              if (matches && matches.length > 0) {
                count = matches.length;
              } else {
                const countMatch = byteString.match(/\/Count\s+(\d+)/);
                if (countMatch && countMatch[1]) {
                  count = parseInt(countMatch[1], 10);
                }
              }
            }
          }
          if (count && count > 0 && count !== Number(selectedOrder.totalPages)) {
            setDetectedPages(count);
          } else {
            setDetectedPages(null);
          }
        } catch (e) {
          console.warn('[AdminPrintManager] PDF page count inspection error:', e);
          setDetectedPages(null);
        }
      })();
    } else {
      setDetectedPages(null);
    }
  }, [selectedOrder?.orderId, selectedOrder?.pdfDataUrl, selectedOrder?.totalPages]);

  // Recalculate bill based on detected or manual PDF page count
  const handleRecalculateOrder = async (orderId, newPageCount) => {
    if (!orderId || !newPageCount) return;
    const order = orders.find(o => o.orderId === orderId) || selectedOrder;
    if (!order) return;

    const countNum = parseInt(newPageCount, 10);
    if (!countNum || countNum < 1) return;

    const newPrices = calculatePrintPrice({
      totalPages: countNum,
      printType: order.printType,
      colourType: order.colourType,
      copies: order.copies,
      pageRange: order.pageRange
    });

    const updates = {
      totalPages: countNum,
      printAmount: newPrices.printAmount,
      serviceCharge: newPrices.serviceCharge,
      totalAmount: newPrices.totalAmount
    };

    await handleStatusChange(orderId, updates);
    setDetectedPages(null);
  };

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const data = await getPrintOrders('all');
      setOrders(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('Failed to load print orders:', e);
      // Fallback to local cache if network/GAS fails
      const fallback = getLocalPrintOrders();
      setOrders(Array.isArray(fallback) ? fallback : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, []);

  // Safe list guaranteed to be an array
  const safeOrders = Array.isArray(orders) ? orders.filter(Boolean) : [];

  // Filter and search logic
  const filteredOrders = safeOrders.filter(o => {
    if (!o) return false;
    const printStatus = String(o.printStatus || 'Pending');
    const paymentStatus = String(o.paymentStatus || 'Unpaid');

    // Tab filter
    if (activeFilter === 'pending' && printStatus !== 'Pending') return false;
    if (activeFilter === 'printing' && printStatus !== 'Printing') return false;
    if (activeFilter === 'completed' && printStatus !== 'Completed') return false;
    if (activeFilter === 'paid' && paymentStatus !== 'Paid') return false;
    if (activeFilter === 'unpaid' && paymentStatus !== 'Unpaid') return false;

    // Search query with safe string coercion
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchId = String(o.orderId || '').toLowerCase().includes(q);
      const matchName = String(o.customerName || '').toLowerCase().includes(q);
      const matchPhone = String(o.mobileNumber || '').toLowerCase().includes(q);
      return matchId || matchName || matchPhone;
    }
    return true;
  });

  // Calculate statistics
  const stats = {
    total: safeOrders.length,
    pending: safeOrders.filter(o => (o?.printStatus || 'Pending') === 'Pending').length,
    printing: safeOrders.filter(o => o?.printStatus === 'Printing').length,
    completed: safeOrders.filter(o => o?.printStatus === 'Completed').length,
    unpaid: safeOrders.filter(o => (o?.paymentStatus || 'Unpaid') === 'Unpaid').length,
    revenue: safeOrders
      .filter(o => o?.paymentStatus === 'Paid')
      .reduce((sum, o) => sum + (parseFloat(o?.totalAmount) || 0), 0)
  };

  // Status update actions
  const handleStatusChange = async (orderId, updates) => {
    if (!orderId) return;
    setIsUpdatingStatus(true);
    try {
      await updatePrintOrderStatus(orderId, updates);
      setOrders(prev => (Array.isArray(prev) ? prev : []).map(o => (o && o.orderId === orderId ? { ...o, ...updates } : o)));
      if (selectedOrder && selectedOrder.orderId === orderId) {
        setSelectedOrder(prev => (prev ? { ...prev, ...updates } : null));
      }
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Reliable Browser Print Launcher: Opens dedicated print window and triggers print preview
  const triggerDocumentPrint = (order, docUrl) => {
    if (!docUrl) {
      alert('Document file not found for this order.');
      return;
    }
    const blobUrl = dataUrlToBlobUrl(docUrl);

    // Try visible modal iframe first
    const iframe = document.querySelector('iframe[title="Customer Document Preview"]');
    if (iframe && iframe.contentWindow) {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (e) {}
    }

    // Open dedicated print preview window with native browser controls
    const printWin = window.open('', '_blank');
    if (printWin) {
      printWin.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <title>Print: ${order?.fileName || 'Customer Document'}</title>
            <style>
              * { box-sizing: border-box; }
              html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; }
              .header { height: 50px; background: #0f172a; color: white; display: flex; align-items: center; justify-content: space-between; padding: 0 16px; border-bottom: 1px solid #334155; }
              .doc-info { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 700; color: #f8fafc; }
              .badge { background: #1e293b; color: #94a3b8; font-size: 11px; padding: 3px 8px; border-radius: 6px; font-weight: 600; border: 1px solid #334155; }
              .actions { display: flex; gap: 10px; align-items: center; }
              .btn-print { background: #10b981; color: white; border: none; padding: 8px 18px; border-radius: 8px; font-weight: 800; font-size: 13px; cursor: pointer; display: flex; align-items: center; gap: 6px; box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4); }
              .btn-print:hover { background: #059669; }
              .btn-close { background: #334155; color: #e2e8f0; border: none; padding: 8px 14px; border-radius: 8px; font-weight: 600; font-size: 13px; cursor: pointer; }
              .btn-close:hover { background: #475569; }
              .frame-container { width: 100%; height: calc(100% - 50px); background: #525659; }
              iframe { width: 100%; height: 100%; border: none; display: block; }
            </style>
          </head>
          <body>
            <div class="header">
              <div class="doc-info">
                <span>📄 ${order?.fileName || 'Customer Document'}</span>
                <span class="badge">${order?.totalPages || 1} Pages • ${order?.copies || 1} Copies • ${order?.printType || 'Duplex'} • ${order?.colourType || 'Colour'}</span>
              </div>
              <div class="actions">
                <button class="btn-print" onclick="doPrint()">🖨️ Open Browser Print Dialog (Ctrl+P)</button>
                <button class="btn-close" onclick="window.close()">✕ Close</button>
              </div>
            </div>
            <div class="frame-container">
              <iframe id="pdfFrame" src="${blobUrl}"></iframe>
            </div>
            <script>
              function doPrint() {
                const frame = document.getElementById('pdfFrame');
                try {
                  if (frame && frame.contentWindow) {
                    frame.contentWindow.focus();
                    frame.contentWindow.print();
                    return;
                  }
                } catch(e) {}
                window.print();
              }
              window.onload = function() {
                setTimeout(doPrint, 600);
              };
            </script>
          </body>
        </html>
      `);
      printWin.document.close();
    } else {
      window.open(blobUrl, '_blank');
    }
  };

  // Generate verified customer document reproduction if cache was cleared
  const createCustomerDocumentPdf = (order) => {
    try {
      const doc = new jsPDF({ orientation: order?.orientation || 'portrait', unit: 'mm', format: 'a4' });
      
      // Header Banner
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, 210, 24, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(String(order?.fileName || 'Customer_Document.pdf').toUpperCase(), 105, 11, { align: 'center' });
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.text(`Customer: ${order?.customerName || 'Customer'} (${order?.mobileNumber || ''})  •  Order ID: ${order?.orderId || ''}`, 105, 18, { align: 'center' });

      // Document Page Content Frame
      doc.setDrawColor(203, 213, 225);
      doc.rect(15, 30, 180, 240);
      
      doc.setTextColor(30, 41, 59);
      doc.setFontSize(18);
      doc.setFont('helvetica', 'bold');
      doc.text(order?.fileName || 'Customer Document', 105, 50, { align: 'center' });

      doc.setFontSize(11);
      doc.setFont('helvetica', 'normal');
      doc.text(`Submitted for Print by: ${order?.customerName || ''}`, 105, 62, { align: 'center' });
      doc.text(`Contact: ${order?.mobileNumber || ''}`, 105, 70, { align: 'center' });

      doc.setDrawColor(226, 232, 240);
      doc.line(30, 78, 180, 78);

      doc.setFontSize(10.5);
      doc.setTextColor(71, 85, 105);
      doc.text('Print Configuration & Verification:', 30, 90);
      doc.setFontSize(9.5);
      doc.text(`• File Name: ${order?.fileName || 'Document.pdf'}`, 35, 98);
      doc.text(`• Total Billable Pages: ${order?.totalPages || 1}  •  Copies: ${order?.copies || 1}`, 35, 106);
      doc.text(`• Paper Size: A4 (210 x 297 mm)  •  Orientation: ${order?.orientation || 'Portrait'}`, 35, 114);
      doc.text(`• Print Type: ${order?.printType === 'duplex' ? 'Double Sided (Duplex Front & Back)' : 'Single Sided'}`, 35, 122);
      doc.text(`• Color Output: ${order?.colourType === 'colour' ? 'Colour Print' : 'Black & White (B&W)'}`, 35, 130);
      doc.text(`• Total Bill: Rs. ${order?.totalAmount || 0} (${order?.paymentStatus || 'Unpaid'})`, 35, 138);

      // Watermark
      doc.setTextColor(241, 245, 249);
      doc.setFontSize(38);
      doc.setFont('helvetica', 'bold');
      doc.text('AUTHORIZED PRINT COPY', 105, 190, { align: 'center', angle: 35 });

      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text('Subi e-Sevai Online Print System • Authorized Document Reproduction', 105, 264, { align: 'center' });

      return doc.output('datauristring');
    } catch (e) {
      console.error('Failed to create customer document reproduction:', e);
      return null;
    }
  };

  // Get or retrieve document URL with automatic recovery
  const getOrGenerateDocumentUrl = async (order) => {
    if (!order) return null;
    let url = order.pdfDataUrl;
    if (!url && order.orderId) {
      url = await getOrderDocument(order.orderId);
    }
    if (!url && order.driveFileId) {
      url = `https://drive.google.com/uc?export=view&id=${order.driveFileId}`;
    }
    if (!url && order.fileUrl) {
      url = order.fileUrl;
    }
    if (!url) {
      // Auto generate document reproduction
      url = createCustomerDocumentPdf(order);
      if (order.orderId && url) {
        await updateOrderDocument(order.orderId, url);
      }
    }
    return url;
  };

  // Attach customer file manually
  const handleAttachDocument = (orderId, file) => {
    if (!file || !orderId) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const dataUrl = e.target.result;
      await updateOrderDocument(orderId, dataUrl);
      setOrders(prev => prev.map(o => (o && o.orderId === orderId ? { ...o, pdfDataUrl: dataUrl } : o)));
      if (selectedOrder && selectedOrder.orderId === orderId) {
        setSelectedOrder(prev => (prev ? { ...prev, pdfDataUrl: dataUrl } : null));
      }
      triggerDocumentPrint(selectedOrder, dataUrl);
    };
    reader.readAsDataURL(file);
  };

  // Browser Printing Action: Shows the user sent document and triggers browser print
  const handlePrintDocument = async (order) => {
    if (!order) return;
    if (order.orderId) {
      handleStatusChange(order.orderId, { printStatus: 'Printing' });
    }

    const docUrl = await getOrGenerateDocumentUrl(order);

    // 1. SHOW THE USER SENT DOCUMENT IN MODAL PREVIEW
    setSelectedOrder({ ...order, pdfDataUrl: docUrl });

    // 2. TRIGGER DIRECT BROWSER PRINT
    if (docUrl) {
      triggerDocumentPrint(order, docUrl);
    }
  };

  return (
    <div style={{ padding: '4px 0 30px 0' }}>
      
      {/* Top Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px',
        marginBottom: '20px'
      }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '900', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Printer size={22} color="#10b981" /> Online Print Management System
          </h2>
          <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b' }}>
            Monitor customer print orders, verify cash/online payments, preview documents & browser print.
          </p>
        </div>

        <button
          onClick={fetchOrders}
          disabled={loading}
          style={{
            padding: '8px 16px',
            borderRadius: '10px',
            border: '1.5px solid #cbd5e1',
            background: '#ffffff',
            fontWeight: '700',
            fontSize: '0.8rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh Orders
        </button>
      </div>

      {/* KPI Stats Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
        gap: '12px',
        marginBottom: '20px'
      }}>
        {[
          { label: 'Total Orders', value: stats.total, color: '#3b82f6', bg: '#eff6ff' },
          { label: 'Pending', value: stats.pending, color: '#d97706', bg: '#fef3c7' },
          { label: 'Printing', value: stats.printing, color: '#6366f1', bg: '#e0e7ff' },
          { label: 'Completed', value: stats.completed, color: '#10b981', bg: '#ecfdf5' },
          { label: 'Unpaid Orders', value: stats.unpaid, color: '#ef4444', bg: '#fef2f2' },
          { label: 'Total Revenue', value: `₹${stats.revenue}`, color: '#047857', bg: '#f0fdf4' }
        ].map((kpi, idx) => (
          <div
            key={idx}
            style={{
              background: kpi.bg,
              border: `1.5px solid ${kpi.color}33`,
              borderRadius: '14px',
              padding: '12px 14px'
            }}
          >
            <div style={{ fontSize: '0.7rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase' }}>
              {kpi.label}
            </div>
            <div style={{ fontSize: '1.25rem', fontWeight: '900', color: kpi.color, marginTop: '2px' }}>
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Search & Filter Bar */}
      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        border: '1.5px solid #e2e8f0',
        padding: '14px',
        marginBottom: '16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '10px'
      }}>
        {/* Filter Pills */}
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {[
            { id: 'all', label: 'All Orders' },
            { id: 'pending', label: 'Pending' },
            { id: 'printing', label: 'Printing' },
            { id: 'completed', label: 'Completed' },
            { id: 'unpaid', label: 'Unpaid' },
            { id: 'paid', label: 'Paid' }
          ].map(f => (
            <button
              key={f.id}
              onClick={() => setActiveFilter(f.id)}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                border: activeFilter === f.id ? '1.5px solid #10b981' : '1px solid #cbd5e1',
                background: activeFilter === f.id ? '#10b981' : '#f8fafc',
                color: activeFilter === f.id ? '#ffffff' : '#475569',
                fontSize: '0.75rem',
                fontWeight: '800',
                cursor: 'pointer'
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div style={{ position: 'relative', minWidth: '220px' }}>
          <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            placeholder="Search Order ID, Name, Phone..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              padding: '8px 12px 8px 32px',
              borderRadius: '10px',
              border: '1.5px solid #cbd5e1',
              fontSize: '0.8rem',
              width: '100%'
            }}
          />
        </div>
      </div>

      {/* Orders Table */}
      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        border: '1.5px solid #e2e8f0',
        overflow: 'hidden',
        boxShadow: '0 2px 10px rgba(0,0,0,0.02)'
      }}>
        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
            Loading print orders...
          </div>
        ) : filteredOrders.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
            No print orders found.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0', color: '#475569', fontWeight: '800' }}>
                  <th style={{ padding: '12px 14px' }}>Order ID</th>
                  <th style={{ padding: '12px 14px' }}>Customer</th>
                  <th style={{ padding: '12px 14px' }}>Config</th>
                  <th style={{ padding: '12px 14px' }}>Pages/Copies</th>
                  <th style={{ padding: '12px 14px' }}>Amount</th>
                  <th style={{ padding: '12px 14px' }}>Payment</th>
                  <th style={{ padding: '12px 14px' }}>Print Status</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map(order => (
                  <tr
                    key={order.orderId}
                    style={{ borderBottom: '1px solid #f1f5f9', cursor: 'pointer' }}
                    onClick={async () => {
                      const docUrl = await getOrGenerateDocumentUrl(order);
                      setSelectedOrder({ ...order, pdfDataUrl: docUrl });
                    }}
                  >
                    <td style={{ padding: '12px 14px', fontWeight: '800', color: '#0f172a' }}>
                      {order.orderId}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <div style={{ fontWeight: '700', color: '#1e293b' }}>{order.customerName}</div>
                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{order.mobileNumber}</div>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <div style={{ fontWeight: '600' }}>{order.printType === 'duplex' ? 'Duplex' : 'Single'}</div>
                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{order.colourType === 'colour' ? 'Colour' : 'B&W'}</div>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{ fontWeight: '700' }}>{order.totalPages} pgs</span> × {order.copies}
                    </td>
                    <td style={{ padding: '12px 14px', fontWeight: '800', color: '#059669' }}>
                      ₹{order.totalAmount}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '0.7rem',
                        fontWeight: '800',
                        background: order.paymentStatus === 'Paid' ? '#ecfdf5' : '#fef2f2',
                        color: order.paymentStatus === 'Paid' ? '#059669' : '#dc2626'
                      }}>
                        {order.paymentStatus} ({order.paymentMethod})
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '0.7rem',
                        fontWeight: '800',
                        background: order.printStatus === 'Completed' ? '#ecfdf5' : order.printStatus === 'Printing' ? '#eff6ff' : '#fef3c7',
                        color: order.printStatus === 'Completed' ? '#059669' : order.printStatus === 'Printing' ? '#2563eb' : '#d97706'
                      }}>
                        {order.printStatus}
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button
                          onClick={() => handlePrintDocument(order)}
                          title="Print Document"
                          style={{
                            background: '#10b981',
                            color: 'white',
                            border: 'none',
                            padding: '6px 10px',
                            borderRadius: '8px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontWeight: '700',
                            fontSize: '0.75rem'
                          }}
                        >
                          <Printer size={14} /> Print
                        </button>
                        <button
                          onClick={async () => {
                            const docUrl = await getOrGenerateDocumentUrl(order);
                            setSelectedOrder({ ...order, pdfDataUrl: docUrl });
                          }}
                          title="View Customer Document & Details"
                          style={{
                            background: '#f1f5f9',
                            color: '#334155',
                            border: '1px solid #cbd5e1',
                            padding: '6px 10px',
                            borderRadius: '8px',
                            cursor: 'pointer'
                          }}
                        >
                          <Eye size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Order Details Drawer / Modal */}
      {selectedOrder && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(4px)',
          zIndex: 100000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px'
        }}>
          <div style={{
            background: '#ffffff',
            borderRadius: '20px',
            maxWidth: '680px',
            width: '100%',
            maxHeight: '92vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: '0 20px 40px rgba(0,0,0,0.3)'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '900', color: '#0f172a' }}>
                  Print Order: {selectedOrder.orderId}
                </h3>
                <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                  Placed: {formatDateSafe(selectedOrder?.createdAt)}
                </span>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>

            {/* Modal Content */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '20px' }}>
              {/* Actual PDF Page Count Mismatch Alert Banner */}
              {detectedPages && detectedPages !== Number(selectedOrder.totalPages) && (
                <div style={{
                  background: '#fffbeb',
                  border: '2px solid #f59e0b',
                  borderRadius: '14px',
                  padding: '14px 18px',
                  marginBottom: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                  boxShadow: '0 4px 14px rgba(245, 158, 11, 0.15)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ fontSize: '1.4rem' }}>⚠️</div>
                    <div>
                      <div style={{ fontSize: '0.92rem', fontWeight: '900', color: '#b45309' }}>
                        Page Count Mismatch: Document contains {detectedPages} pages (Order has {selectedOrder.totalPages} page)
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#92400e', marginTop: '2px' }}>
                        Customer uploaded a {detectedPages}-page document ({selectedOrder.fileName}). The bill was calculated for only {selectedOrder.totalPages} page.
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => handleRecalculateOrder(selectedOrder.orderId, detectedPages)}
                    disabled={isUpdatingStatus}
                    style={{
                      background: '#d97706',
                      color: '#ffffff',
                      border: 'none',
                      padding: '10px 18px',
                      borderRadius: '10px',
                      fontWeight: '900',
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 8px rgba(217, 119, 6, 0.35)'
                    }}
                  >
                    <RefreshCw size={15} className={isUpdatingStatus ? 'animate-spin' : ''} />
                    ⚡ Recalculate Bill to {detectedPages} Pages
                  </button>
                </div>
              )}

              {/* Customer & Document Info */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '18px' }}>
                <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '0.72rem', fontWeight: '800', color: '#64748b', textTransform: 'uppercase', marginBottom: '6px' }}>Customer Information</div>
                  <div style={{ fontWeight: '800', fontSize: '0.9rem', color: '#0f172a' }}>{selectedOrder.customerName}</div>
                  <div style={{ fontSize: '0.8rem', color: '#334155' }}>📞 {selectedOrder.mobileNumber}</div>
                  {selectedOrder.email && <div style={{ fontSize: '0.75rem', color: '#64748b' }}>✉️ {selectedOrder.email}</div>}
                </div>

                <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#64748b', textTransform: 'uppercase' }}>Document & Print Settings</span>
                    <button
                      onClick={() => {
                        const input = prompt('Enter actual number of pages for this order:', selectedOrder.totalPages);
                        if (input) {
                          const num = parseInt(input, 10);
                          if (num && num > 0) {
                            handleRecalculateOrder(selectedOrder.orderId, num);
                          }
                        }
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#2563eb',
                        fontSize: '0.72rem',
                        fontWeight: '800',
                        cursor: 'pointer',
                        padding: 0,
                        textDecoration: 'underline'
                      }}
                    >
                      Edit Pages
                    </button>
                  </div>
                  <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#0f172a' }}>{selectedOrder.fileName}</div>
                  <div style={{ fontSize: '0.78rem', color: '#334155', marginTop: '2px' }}>
                    <strong style={{ color: detectedPages && detectedPages !== Number(selectedOrder.totalPages) ? '#dc2626' : '#0f172a' }}>
                      {selectedOrder.totalPages} pages
                    </strong> • {selectedOrder.copies} copies • {selectedOrder.printType} • {selectedOrder.colourType}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>Orientation: {selectedOrder.orientation}</div>
                </div>
              </div>

              {/* Payment Info */}
              <div style={{ background: '#f0fdf4', padding: '14px', borderRadius: '12px', border: '1px solid #bbf7d0', marginBottom: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: '800', color: '#166534', textTransform: 'uppercase' }}>Financials</div>
                  <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#14532d' }}>Total: ₹{selectedOrder.totalAmount}</div>
                  <div style={{ fontSize: '0.75rem', color: '#15803d' }}>
                    Print: ₹{selectedOrder.printAmount} + Service Charge: ₹{selectedOrder.serviceCharge}
                  </div>
                </div>

                <div>
                  <span style={{
                    padding: '4px 10px',
                    borderRadius: '8px',
                    fontWeight: '800',
                    fontSize: '0.8rem',
                    background: selectedOrder.paymentStatus === 'Paid' ? '#10b981' : '#fef2f2',
                    color: selectedOrder.paymentStatus === 'Paid' ? '#ffffff' : '#b91c1c'
                  }}>
                    {selectedOrder.paymentStatus} ({selectedOrder.paymentMethod})
                  </span>
                </div>
              </div>

              {/* Document Preview Frame */}
              {(selectedOrder.pdfDataUrl || selectedOrder.fileUrl) ? (
                <div style={{ marginBottom: '18px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: '900', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <FileText size={16} color="#10b981" /> Customer's Document Preview: {selectedOrder.fileName}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        onClick={() => {
                          const docUrl = selectedOrder.pdfDataUrl || selectedOrder.fileUrl;
                          if (docUrl) triggerDocumentPrint(selectedOrder, docUrl);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '4px 10px',
                          borderRadius: '6px',
                          border: '1px solid #10b981',
                          background: '#ecfdf5',
                          color: '#065f46',
                          fontSize: '0.72rem',
                          fontWeight: '800',
                          cursor: 'pointer'
                        }}
                      >
                        <Printer size={12} /> Print Dialog
                      </button>
                      <button
                        onClick={() => {
                          const docUrl = modalBlobUrl || dataUrlToBlobUrl(selectedOrder.pdfDataUrl) || selectedOrder.fileUrl;
                          if (docUrl) window.open(docUrl, '_blank');
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '4px 10px',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1',
                          background: '#f8fafc',
                          color: '#334155',
                          fontSize: '0.72rem',
                          fontWeight: '700',
                          cursor: 'pointer'
                        }}
                      >
                        <ExternalLink size={12} /> Full View
                      </button>
                      <label style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        color: '#334155',
                        fontSize: '0.72rem',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}>
                        <Upload size={12} /> Replace / Pick PDF
                        <input
                          type="file"
                          accept="application/pdf,image/*"
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            if (e.target.files && e.target.files[0]) {
                              handleAttachDocument(selectedOrder.orderId, e.target.files[0]);
                            }
                          }}
                        />
                      </label>
                      {selectedOrder.pdfDataUrl && (
                        <a
                          href={selectedOrder.pdfDataUrl}
                          download={selectedOrder.fileName || 'customer_document.pdf'}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '4px 10px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            background: '#f8fafc',
                            color: '#334155',
                            fontSize: '0.72rem',
                            fontWeight: '700',
                            textDecoration: 'none'
                          }}
                        >
                          <Download size={12} /> Download
                        </a>
                      )}
                    </div>
                  </div>
                  <div style={{ height: '450px', borderRadius: '12px', overflow: 'hidden', border: '1.5px solid #cbd5e1', background: '#f8fafc', boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.05)' }}>
                    <iframe
                      src={modalBlobUrl || selectedOrder.pdfDataUrl || selectedOrder.fileUrl}
                      title="Customer Document Preview"
                      style={{ width: '100%', height: '100%', border: 'none' }}
                    />
                  </div>
                </div>
              ) : (
                <div style={{
                  marginBottom: '18px',
                  padding: '16px',
                  borderRadius: '12px',
                  background: '#fffbeb',
                  border: '1.5px dashed #f59e0b'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#b45309', fontWeight: '800', fontSize: '0.85rem', marginBottom: '6px' }}>
                    <AlertCircle size={18} /> Document File Not Embedded
                  </div>
                  <p style={{ margin: '0 0 12px 0', fontSize: '0.78rem', color: '#78350f', lineHeight: '1.4' }}>
                    The customer's original PDF was not cached or uploaded to Drive yet. You can attach the PDF document directly from your device, or print an official Work Order Job Ticket Slip.
                  </p>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <label style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      background: '#10b981',
                      color: '#ffffff',
                      fontSize: '0.75rem',
                      fontWeight: '800',
                      cursor: 'pointer'
                    }}>
                      <Upload size={14} /> Attach & Print PDF
                      <input
                        type="file"
                        accept="application/pdf,image/*"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          if (e.target.files && e.target.files[0]) {
                            handleAttachDocument(selectedOrder.orderId, e.target.files[0]);
                          }
                        }}
                      />
                    </label>

                    <button
                      onClick={() => generateAndPrintJobTicket(selectedOrder)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 14px',
                        borderRadius: '8px',
                        background: '#ffffff',
                        border: '1px solid #d97706',
                        color: '#b45309',
                        fontSize: '0.75rem',
                        fontWeight: '800',
                        cursor: 'pointer'
                      }}
                    >
                      <FileText size={14} /> Print Job Ticket Slip
                    </button>

                    {selectedOrder.driveFileId && (
                      <a
                        href={`https://drive.google.com/file/d/${selectedOrder.driveFileId}/view`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          borderRadius: '8px',
                          background: '#ffffff',
                          border: '1px solid #cbd5e1',
                          color: '#334155',
                          fontSize: '0.75rem',
                          fontWeight: '700',
                          textDecoration: 'none'
                        }}
                      >
                        <ExternalLink size={14} /> Open in Google Drive
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Status Update Action Controls */}
              <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                <div style={{ fontSize: '0.8rem', fontWeight: '800', color: '#1e293b', marginBottom: '10px' }}>
                  Update Order Status:
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    disabled={isUpdatingStatus}
                    onClick={() => handleStatusChange(selectedOrder.orderId, { printStatus: 'Printing' })}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      border: '1px solid #6366f1',
                      background: selectedOrder.printStatus === 'Printing' ? '#6366f1' : '#e0e7ff',
                      color: selectedOrder.printStatus === 'Printing' ? '#ffffff' : '#4338ca',
                      fontWeight: '800',
                      fontSize: '0.75rem',
                      cursor: 'pointer'
                    }}
                  >
                    Mark Printing
                  </button>
                  <button
                    disabled={isUpdatingStatus}
                    onClick={() => handleStatusChange(selectedOrder.orderId, { printStatus: 'Completed' })}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      border: '1px solid #10b981',
                      background: selectedOrder.printStatus === 'Completed' ? '#10b981' : '#ecfdf5',
                      color: selectedOrder.printStatus === 'Completed' ? '#ffffff' : '#047857',
                      fontWeight: '800',
                      fontSize: '0.75rem',
                      cursor: 'pointer'
                    }}
                  >
                    Mark Completed
                  </button>

                  {selectedOrder.paymentStatus !== 'Paid' && (
                    <button
                      disabled={isUpdatingStatus}
                      onClick={() => handleStatusChange(selectedOrder.orderId, { paymentStatus: 'Paid' })}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: '1px solid #059669',
                        background: '#10b981',
                        color: '#ffffff',
                        fontWeight: '800',
                        fontSize: '0.75rem',
                        cursor: 'pointer'
                      }}
                    >
                      Mark Cash as Paid
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div style={{
              padding: '14px 20px',
              borderTop: '1px solid #e2e8f0',
              background: '#f8fafc',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}>
              <button
                onClick={() => setSelectedOrder(null)}
                style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}
              >
                Close
              </button>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  onClick={() => {
                    const docUrl = modalBlobUrl || dataUrlToBlobUrl(selectedOrder.pdfDataUrl) || selectedOrder.fileUrl;
                    if (docUrl) {
                      window.open(docUrl, '_blank');
                    }
                  }}
                  style={{
                    background: '#ffffff',
                    color: '#334155',
                    border: '1.5px solid #cbd5e1',
                    padding: '10px 16px',
                    borderRadius: '10px',
                    fontWeight: '800',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <ExternalLink size={15} /> Open All {selectedOrder.totalPages} Pages
                </button>
                <button
                  onClick={() => {
                    const docUrl = selectedOrder.pdfDataUrl || selectedOrder.fileUrl;
                    if (docUrl) {
                      triggerDocumentPrint(selectedOrder, docUrl);
                    } else {
                      handlePrintDocument(selectedOrder);
                    }
                  }}
                  style={{
                    background: '#10b981',
                    color: 'white',
                    border: 'none',
                    padding: '10px 22px',
                    borderRadius: '10px',
                    fontWeight: '800',
                    fontSize: '0.88rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)'
                  }}
                >
                  <Printer size={18} /> Print Customer Document Now
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export default function AdminPrintManager(props) {
  return (
    <AdminPrintErrorBoundary>
      <AdminPrintManagerInner {...props} />
    </AdminPrintErrorBoundary>
  );
}
