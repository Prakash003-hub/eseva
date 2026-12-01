/**
 * Online Print Management System - User Application
 * Complete customer flow: Upload, Multi-Image Editor, Layouts, PDF Preview, Print Setup, Pricing, Payment, Order Tracking.
 */

import React, { useState, useEffect, useRef } from 'react';
import { PDFDocument } from 'pdf-lib';
import { 
  Printer, 
  Upload, 
  FileText, 
  Image as ImageIcon, 
  Trash2, 
  RotateCw, 
  RotateCcw, 
  Sliders, 
  CheckCircle2, 
  ArrowRight, 
  ArrowLeft, 
  Plus, 
  Copy, 
  Eye, 
  Download, 
  Search, 
  CreditCard, 
  Banknote, 
  Info, 
  HelpCircle, 
  ShieldCheck, 
  Scissors, 
  Maximize2, 
  RefreshCw, 
  Layers, 
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Sparkles
} from 'lucide-react';
import { 
  calculatePrintPrice, 
  submitPrintOrder, 
  getPrintOrders, 
  loadRazorpayScript, 
  DEFAULT_PRICING 
} from '../services/printService';
import { 
  generateA4PdfFromImages, 
  LAYOUT_OPTIONS 
} from '../utils/pdfGenerator';
import { 
  renderProcessedImage, 
  createDefaultEditState, 
  canvasToDataUrl 
} from '../utils/imageEditor';

export default function PrintPortal({ currentUser, onLoginTrigger, systemSettings }) {
  // Navigation / Step state: 'home' | 'upload' | 'editor' | 'layout' | 'preview' | 'setup' | 'payment' | 'success' | 'tracker'
  const [currentStep, setCurrentStep] = useState('home');

  // Uploaded items state
  const [uploadMode, setUploadMode] = useState(null); // 'images' | 'pdf'
  const [imageItems, setImageItems] = useState([]); // [{ id, file, name, size, previewUrl, editState }]
  const [uploadedPdf, setUploadedPdf] = useState(null); // { file, name, size, dataUrl, pageCount }
  const [selectedImageIds, setSelectedImageIds] = useState(new Set());

  // Editing modal state
  const [editingItem, setEditingItem] = useState(null);
  const [tempEditState, setTempEditState] = useState(null);
  const [previewCanvasUrl, setPreviewCanvasUrl] = useState('');
  const [isProcessingEdit, setIsProcessingEdit] = useState(false);

  // Layout configuration state
  const [selectedLayout, setSelectedLayout] = useState('1-per-page');
  const [orientation, setOrientation] = useState('portrait');
  const [marginMm, setMarginMm] = useState(10);
  const [qualityMode, setQualityMode] = useState('high');

  // Generated PDF state
  const [generatedPdf, setGeneratedPdf] = useState(null); // { blob, dataUrl, pageCount, fileSizeFormatted }
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  // Print Setup Configuration
  const [printType, setPrintType] = useState('single'); // 'single' | 'duplex'
  const [colourType, setColourType] = useState('bw'); // 'bw' | 'colour'
  const [copies, setCopies] = useState(1);
  const [pageRange, setPageRange] = useState('');
  const [customerName, setCustomerName] = useState(currentUser?.name || '');
  const [customerPhone, setCustomerPhone] = useState(currentUser?.phone || '');
  const [customerEmail, setCustomerEmail] = useState(currentUser?.email || '');

  // Payment & Order states
  const [paymentMethod, setPaymentMethod] = useState('online'); // 'online' | 'cash'
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Order Tracker state
  const [trackQuery, setTrackQuery] = useState('');
  const [trackedOrders, setTrackedOrders] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);

  // Update customer information if user logs in
  useEffect(() => {
    if (currentUser) {
      if (!customerName) setCustomerName(currentUser.name || '');
      if (!customerPhone) setCustomerPhone(currentUser.phone || '');
      if (!customerEmail) setCustomerEmail(currentUser.email || '');
    }
  }, [currentUser]);

  // Pricing calculation
  const totalDocumentPages = uploadedPdf ? uploadedPdf.pageCount : (generatedPdf?.pageCount || 1);
  const priceDetails = calculatePrintPrice({
    totalPages: totalDocumentPages,
    printType,
    colourType,
    copies,
    pageRange
  });

  // --- FILE HANDLING ---
  const detectPdfPages = async (pdf, dataUrl) => {
    let pageCount = null;
    // Method 1: pdf-lib via arrayBuffer
    try {
      if (pdf && typeof pdf.arrayBuffer === 'function') {
        const ab = await pdf.arrayBuffer();
        const pdfDoc = await PDFDocument.load(ab, { ignoreEncryption: true });
        pageCount = pdfDoc.getPageCount();
      }
    } catch (e) {
      console.warn('[PrintPortal] pdf-lib arrayBuffer page count error:', e);
    }

    // Method 2: pdf-lib via base64 dataUrl
    if (!pageCount && dataUrl && dataUrl.startsWith('data:')) {
      try {
        const parts = dataUrl.split(',');
        const byteString = atob(parts[1]);
        const ab = new ArrayBuffer(byteString.length);
        const ia = new Uint8Array(ab);
        for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
        const pdfDoc = await PDFDocument.load(ab, { ignoreEncryption: true });
        pageCount = pdfDoc.getPageCount();
      } catch (e) {}
    }

    // Method 3: Regex scan for /Count in /Pages catalog
    if (!pageCount && dataUrl && dataUrl.startsWith('data:')) {
      try {
        const byteString = atob(dataUrl.split(',')[1]);
        const countMatch = byteString.match(/\/Count\s+(\d+)/);
        if (countMatch && countMatch[1]) {
          pageCount = parseInt(countMatch[1], 10);
        }
      } catch (e) {}
    }

    // Method 4: Regex scan for /Type /Page occurrences
    if (!pageCount && dataUrl && dataUrl.startsWith('data:')) {
      try {
        const byteString = atob(dataUrl.split(',')[1]);
        const pageMatches = byteString.match(/\/Type\s*\/Page\b/g);
        if (pageMatches && pageMatches.length > 0) {
          pageCount = pageMatches.length;
        }
      } catch (e) {}
    }

    return pageCount && pageCount > 0 ? pageCount : 1;
  };

  const processSelectedFiles = async (files) => {
    if (!files || files.length === 0) return;

    const pdfFiles = files.filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    const imgFiles = files.filter(f => f.type.startsWith('image/'));

    if (pdfFiles.length > 0) {
      // PDF Mode
      const pdf = pdfFiles[0];
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const dataUrl = ev.target.result;
        const pageCount = await detectPdfPages(pdf, dataUrl);

        setUploadedPdf({
          file: pdf,
          name: pdf.name,
          size: (pdf.size / (1024 * 1024)).toFixed(2) + ' MB',
          dataUrl: dataUrl,
          pageCount: Math.max(1, pageCount)
        });
        setUploadMode('pdf');
        setCurrentStep('preview');
      };
      reader.readAsDataURL(pdf);
    } else if (imgFiles.length > 0) {
      // Image Mode
      const newItems = imgFiles.map((file, idx) => ({
        id: 'img_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7) + '_' + idx,
        file,
        name: file.name,
        size: (file.size / 1024).toFixed(1) + ' KB',
        previewUrl: URL.createObjectURL(file),
        editState: createDefaultEditState()
      }));

      setImageItems(prev => [...prev, ...newItems]);
      setUploadMode('images');
      setCurrentStep('editor');
    }
  };

  const handleFilesSelected = (e) => {
    const files = Array.from(e.target.files || []);
    processSelectedFiles(files);
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer && e.dataTransfer.files) {
      processSelectedFiles(Array.from(e.dataTransfer.files));
    }
  };

  // --- IMAGE EDITOR ACTIONS ---
  const handleOpenEditor = async (item) => {
    setEditingItem(item);
    setTempEditState({ ...item.editState });
    setIsProcessingEdit(true);
    try {
      const canvas = await renderProcessedImage(item.previewUrl, item.editState);
      setPreviewCanvasUrl(canvasToDataUrl(canvas, 'image/jpeg', 0.85));
    } finally {
      setIsProcessingEdit(false);
    }
  };

  const handleUpdateTempEdit = async (updates) => {
    if (!editingItem) return;
    const newState = { ...tempEditState, ...updates };
    setTempEditState(newState);
    setIsProcessingEdit(true);
    try {
      const canvas = await renderProcessedImage(editingItem.previewUrl, newState);
      setPreviewCanvasUrl(canvasToDataUrl(canvas, 'image/jpeg', 0.85));
    } finally {
      setIsProcessingEdit(false);
    }
  };

  const handleSaveEdit = () => {
    if (!editingItem) return;
    setImageItems(prev => prev.map(item => {
      if (item.id === editingItem.id) {
        return { ...item, editState: tempEditState };
      }
      return item;
    }));
    setEditingItem(null);
    setTempEditState(null);
  };

  const handleReorderImage = (fromIdx, toIdx) => {
    if (toIdx < 0 || toIdx >= imageItems.length) return;
    const updated = [...imageItems];
    const [moved] = updated.splice(fromIdx, 1);
    updated.splice(toIdx, 0, moved);
    setImageItems(updated);
  };

  const handleDeleteImage = (id) => {
    setImageItems(prev => prev.filter(item => item.id !== id));
    setSelectedImageIds(prev => {
      const copy = new Set(prev);
      copy.delete(id);
      return copy;
    });
  };

  const handleBatchRotate = (degrees) => {
    if (selectedImageIds.size === 0) return;
    setImageItems(prev => prev.map(item => {
      if (selectedImageIds.has(item.id)) {
        const curr = item.editState.rotation || 0;
        return {
          ...item,
          editState: { ...item.editState, rotation: (curr + degrees + 360) % 360 }
        };
      }
      return item;
    }));
  };

  const handleBatchFilter = (filterName) => {
    if (selectedImageIds.size === 0) return;
    setImageItems(prev => prev.map(item => {
      if (selectedImageIds.has(item.id)) {
        return {
          ...item,
          editState: { ...item.editState, filter: filterName }
        };
      }
      return item;
    }));
  };

  const handleBatchDelete = () => {
    if (selectedImageIds.size === 0) return;
    setImageItems(prev => prev.filter(item => !selectedImageIds.has(item.id)));
    setSelectedImageIds(new Set());
  };

  // --- PDF GENERATION ---
  const handleGeneratePdf = async () => {
    if (imageItems.length === 0) return;
    setIsGeneratingPdf(true);
    setErrorMsg('');
    try {
      const res = await generateA4PdfFromImages({
        images: imageItems,
        layout: selectedLayout,
        orientation,
        marginMm,
        quality: qualityMode
      });
      setGeneratedPdf(res);
      setCurrentStep('preview');
    } catch (err) {
      console.error('PDF Generation failed:', err);
      setErrorMsg('Failed to generate high-resolution PDF. Please try again.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // --- SUBMIT ORDER ---
  const handleFinalOrderSubmit = async () => {
    if (!customerName.trim() || !customerPhone.trim()) {
      setErrorMsg('Please enter your Name and Mobile Number.');
      return;
    }

    setIsSubmittingOrder(true);
    setErrorMsg('');

    let pdfDataUrl = uploadedPdf ? uploadedPdf.dataUrl : generatedPdf?.dataUrl;

    // Safety: If images were uploaded and PDF wasn't generated yet, generate it automatically now
    if (!pdfDataUrl && imageItems.length > 0) {
      try {
        const res = await generateA4PdfFromImages({
          images: imageItems,
          layout: selectedLayout,
          orientation,
          marginMm,
          quality: qualityMode
        });
        pdfDataUrl = res.dataUrl;
        setGeneratedPdf(res);
      } catch (genErr) {
        console.error('Auto PDF generation on submit failed:', genErr);
      }
    }

    const fileName = uploadedPdf ? uploadedPdf.name : `Print_${imageItems.length}_Images_${selectedLayout}.pdf`;

    const orderPayload = {
      customerName: customerName.trim(),
      mobileNumber: customerPhone.trim(),
      email: customerEmail.trim(),
      fileName,
      pdfDataUrl,
      totalPages: totalDocumentPages,
      copies,
      printType,
      colourType,
      paperSize: 'A4',
      orientation,
      pageRange: pageRange || 'All',
      printAmount: priceDetails.printAmount,
      serviceCharge: priceDetails.serviceCharge,
      totalAmount: priceDetails.totalAmount,
      paymentMethod
    };

    if (paymentMethod === 'online') {
      // Online payment via Razorpay / UPI
      const scriptLoaded = await loadRazorpayScript();
      if (scriptLoaded && window.Razorpay) {
        try {
          const rzpKey = import.meta.env.VITE_RAZORPAY_KEY_ID || 'rzp_test_placeholder';
          const options = {
            key: rzpKey,
            amount: priceDetails.totalAmount * 100, // in paise
            currency: 'INR',
            name: 'Subi e-Sevai Online Print',
            description: `Print Order (${totalDocumentPages} pages, ${copies} copies)`,
            image: '/whatsbro_logo.png',
            prefill: {
              name: customerName,
              contact: customerPhone,
              email: customerEmail
            },
            theme: { color: '#10b981' },
            handler: async function (response) {
              // Verified payment callback
              orderPayload.paymentStatus = 'Paid';
              orderPayload.razorpayPaymentId = response.razorpay_payment_id;
              orderPayload.razorpayOrderId = response.razorpay_order_id;
              const res = await submitPrintOrder(orderPayload);
              setCompletedOrder(res.order);
              setCurrentStep('success');
              setIsSubmittingOrder(false);
            },
            modal: {
              ondismiss: function () {
                setIsSubmittingOrder(false);
              }
            }
          };
          const rzp = new window.Razorpay(options);
          rzp.open();
          return;
        } catch (err) {
          console.warn('Razorpay checkout failed, proceeding with direct confirmation:', err);
        }
      }
    }

    // Direct Cash Payment or fallback submission
    const res = await submitPrintOrder(orderPayload);
    setCompletedOrder(res.order);
    setCurrentStep('success');
    setIsSubmittingOrder(false);
  };

  // --- ORDER TRACKER ---
  const handleTrackSearch = async (e) => {
    e.preventDefault();
    if (!trackQuery.trim()) return;
    const orders = await getPrintOrders('all');
    const q = trackQuery.trim().toLowerCase();
    const matched = orders.filter(o => 
      o.orderId.toLowerCase().includes(q) || 
      o.mobileNumber.toLowerCase().includes(q) ||
      o.customerName.toLowerCase().includes(q)
    );
    setTrackedOrders(matched);
    setHasSearched(true);
  };

  // --- RENDER WORKFLOW ---

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto', padding: '16px 12px 60px 12px', minHeight: '85vh' }}>
      
      {/* Top Breadcrumb / Progress Bar */}
      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        padding: '12px 18px',
        marginBottom: '20px',
        border: '1.5px solid #e2e8f0',
        boxShadow: '0 4px 14px rgba(0,0,0,0.03)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '8px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{
            width: '36px',
            height: '36px',
            borderRadius: '10px',
            background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            color: 'white',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <Printer size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: '#0f172a' }}>
              Online Print Service
            </h2>
            <p style={{ margin: 0, fontSize: '0.72rem', color: '#64748b' }}>
              ஆன்லைன் அச்சு சேவை • Documents & Photos
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {currentStep !== 'home' && (
            <button
              onClick={() => setCurrentStep('home')}
              style={{
                fontSize: '0.78rem',
                fontWeight: '700',
                padding: '6px 12px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#f8fafc',
                cursor: 'pointer',
                color: '#475569'
              }}
            >
              Home
            </button>
          )}
          <button
            onClick={() => setCurrentStep('tracker')}
            style={{
              fontSize: '0.78rem',
              fontWeight: '700',
              padding: '6px 14px',
              borderRadius: '8px',
              border: '1.5px solid #10b981',
              background: currentStep === 'tracker' ? '#10b981' : '#ecfdf5',
              color: currentStep === 'tracker' ? '#ffffff' : '#047857',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Search size={14} /> My Orders / நிலை அறி
          </button>
        </div>
      </div>

      {errorMsg && (
        <div style={{
          padding: '12px 16px',
          background: '#fef2f2',
          border: '1.5px solid #fecaca',
          borderRadius: '12px',
          color: '#b91c1c',
          marginBottom: '16px',
          fontSize: '0.85rem',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <Info size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 1. HOME LANDING VIEW */}
      {currentStep === 'home' && (
        <div>
          {/* Hero Banner */}
          <div style={{
            background: 'linear-gradient(135deg, #065f46 0%, #047857 50%, #10b981 100%)',
            borderRadius: '20px',
            padding: '30px 24px',
            color: 'white',
            marginBottom: '24px',
            position: 'relative',
            overflow: 'hidden',
            boxShadow: '0 10px 25px -5px rgba(5, 150, 105, 0.4)'
          }}>
            <div style={{ maxWidth: '600px', position: 'relative', zIndex: 2 }}>
              <span style={{
                background: 'rgba(255,255,255,0.2)',
                padding: '4px 12px',
                borderRadius: '20px',
                fontSize: '0.75rem',
                fontWeight: '700',
                letterSpacing: '0.05em',
                textTransform: 'uppercase'
              }}>
                Fast • High Quality • Direct Pickup
              </span>
              <h1 style={{ fontSize: '1.8rem', fontWeight: '900', margin: '12px 0 8px 0', lineHeight: 1.25 }}>
                Print Documents & Photos Online
              </h1>
              <p style={{ fontSize: '0.9rem', color: '#e6fffa', lineHeight: 1.5, marginBottom: '20px' }}>
                Upload your PDFs or multiple images, crop & edit photos, select A4 layouts, and place your order instantly. Collect crisp prints directly from our shop!
              </p>

              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <label style={{
                  background: '#ffffff',
                  color: '#065f46',
                  fontWeight: '800',
                  padding: '12px 22px',
                  borderRadius: '12px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                  fontSize: '0.9rem'
                }}>
                  <Upload size={18} /> Upload Documents / Images
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/png,image/jpeg,image/jpg,image/webp"
                    onChange={handleFilesSelected}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Quick Choice Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px', marginBottom: '28px' }}>
            {/* Upload PDF Card */}
            <label 
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleFileDrop}
              style={{
              background: '#ffffff',
              border: '2px dashed #cbd5e1',
              borderRadius: '16px',
              padding: '24px',
              textAlign: 'center',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px'
            }}>
              <div style={{
                width: '56px',
                height: '56px',
                borderRadius: '14px',
                background: '#eff6ff',
                color: '#2563eb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FileText size={28} />
              </div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '800', color: '#1e293b' }}>
                Print PDF Document
              </h3>
              <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b' }}>
                Aadhaar card, Smart card, Marksheets, application forms, certificates.
              </p>
              <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#2563eb' }}>
                Select PDF file or Drag & Drop →
              </span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleFilesSelected}
                style={{ display: 'none' }}
              />
            </label>

            {/* Upload Images Card */}
            <label 
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleFileDrop}
              style={{
              background: '#ffffff',
              border: '2px dashed #cbd5e1',
              borderRadius: '16px',
              padding: '24px',
              textAlign: 'center',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px'
            }}>
              <div style={{
                width: '56px',
                height: '56px',
                borderRadius: '14px',
                background: '#ecfdf5',
                color: '#059669',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <ImageIcon size={28} />
              </div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '800', color: '#1e293b' }}>
                Upload & Edit Images
              </h3>
              <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b' }}>
                Photos, passport size photos, ID cards, document photos. Crop & filter before printing.
              </p>
              <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#059669' }}>
                Select Multiple Images →
              </span>
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg,image/jpg,image/webp"
                onChange={handleFilesSelected}
                style={{ display: 'none' }}
              />
            </label>
          </div>

          {/* Pricing Transparent Guide */}
          <div style={{
            background: '#ffffff',
            borderRadius: '16px',
            border: '1.5px solid #e2e8f0',
            padding: '20px',
            marginBottom: '24px'
          }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '1rem', fontWeight: '800', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ShieldCheck size={18} color="#10b981" /> Transparent Printing Rates / கட்டண விவரம்
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
              <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#64748b' }}>Single-Sided (ஒரு பக்கம்)</span>
                <div style={{ fontSize: '1.1rem', fontWeight: '900', color: '#0f172a', margin: '4px 0' }}>B&W: ₹2 • Colour: ₹10</div>
                <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>Per standard A4 page</span>
              </div>
              <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#64748b' }}>Front & Back (இரு பக்கம்)</span>
                <div style={{ fontSize: '1.1rem', fontWeight: '900', color: '#0f172a', margin: '4px 0' }}>B&W: ₹1 • Colour: ₹10</div>
                <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>Per physical A4 sheet (2 pages)</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. ADVANCED MULTI-IMAGE EDITOR GALLERY */}
      {currentStep === 'editor' && (
        <div>
          {/* Top Bar for Editor */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            marginBottom: '16px',
            background: '#ffffff',
            padding: '14px 18px',
            borderRadius: '16px',
            border: '1.5px solid #e2e8f0'
          }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '800', color: '#0f172a' }}>
                Image Gallery ({imageItems.length} photos)
              </h3>
              <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b' }}>
                Click any photo to crop or filter. Drag or use arrows to rearrange.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <label style={{
                background: '#f1f5f9',
                color: '#334155',
                padding: '8px 14px',
                borderRadius: '10px',
                fontWeight: '700',
                fontSize: '0.8rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}>
                <Plus size={16} /> Add More
                <input
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/jpg,image/webp"
                  onChange={handleFilesSelected}
                  style={{ display: 'none' }}
                />
              </label>

              {imageItems.length > 0 && (
                <button
                  onClick={() => setCurrentStep('layout')}
                  style={{
                    background: '#10b981',
                    color: '#ffffff',
                    border: 'none',
                    padding: '8px 18px',
                    borderRadius: '10px',
                    fontWeight: '800',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)'
                  }}
                >
                  Configure A4 Layout <ArrowRight size={16} />
                </button>
              )}
            </div>
          </div>

          {/* Batch Action Bar if any items selected */}
          {selectedImageIds.size > 0 && (
            <div style={{
              background: '#ecfdf5',
              border: '1.5px solid #86efac',
              borderRadius: '12px',
              padding: '10px 16px',
              marginBottom: '16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px'
            }}>
              <span style={{ fontSize: '0.82rem', fontWeight: '800', color: '#065f46' }}>
                {selectedImageIds.size} selected
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  onClick={() => handleBatchRotate(90)}
                  style={{ fontSize: '0.75rem', fontWeight: '700', padding: '6px 10px', borderRadius: '6px', background: '#ffffff', border: '1px solid #cbd5e1', cursor: 'pointer' }}
                >
                  Rotate 90°
                </button>
                <button
                  onClick={() => handleBatchFilter('grayscale')}
                  style={{ fontSize: '0.75rem', fontWeight: '700', padding: '6px 10px', borderRadius: '6px', background: '#ffffff', border: '1px solid #cbd5e1', cursor: 'pointer' }}
                >
                  Grayscale
                </button>
                <button
                  onClick={() => handleBatchFilter('bw')}
                  style={{ fontSize: '0.75rem', fontWeight: '700', padding: '6px 10px', borderRadius: '6px', background: '#ffffff', border: '1px solid #cbd5e1', cursor: 'pointer' }}
                >
                  B&W Doc
                </button>
                <button
                  onClick={handleBatchDelete}
                  style={{ fontSize: '0.75rem', fontWeight: '700', padding: '6px 10px', borderRadius: '6px', background: '#fef2f2', border: '1px solid #fecaca', color: '#dc2626', cursor: 'pointer' }}
                >
                  Delete Selected
                </button>
              </div>
            </div>
          )}

          {/* Grid of Images */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: '14px'
          }}>
            {imageItems.map((item, idx) => (
              <div
                key={item.id}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  border: selectedImageIds.has(item.id) ? '2px solid #10b981' : '1.5px solid #e2e8f0',
                  overflow: 'hidden',
                  position: 'relative',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                  display: 'flex',
                  flexDirection: 'column'
                }}
              >
                {/* Image Number Badge & Checkbox */}
                <div style={{
                  position: 'absolute',
                  top: '8px',
                  left: '8px',
                  zIndex: 2,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <input
                    type="checkbox"
                    checked={selectedImageIds.has(item.id)}
                    onChange={(e) => {
                      const copy = new Set(selectedImageIds);
                      if (e.target.checked) copy.add(item.id);
                      else copy.delete(item.id);
                      setSelectedImageIds(copy);
                    }}
                    style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                  />
                  <span style={{
                    background: 'rgba(15, 23, 42, 0.75)',
                    color: 'white',
                    fontSize: '0.68rem',
                    fontWeight: '800',
                    padding: '2px 6px',
                    borderRadius: '6px'
                  }}>
                    #{idx + 1}
                  </span>
                </div>

                {/* Thumbnail Display */}
                <div 
                  onClick={() => handleOpenEditor(item)}
                  style={{
                    height: '140px',
                    background: '#f8fafc',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    overflow: 'hidden',
                    padding: '6px'
                  }}
                >
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    style={{
                      maxHeight: '100%',
                      maxWidth: '100%',
                      objectFit: 'contain',
                      transform: `rotate(${item.editState?.rotation || 0}deg) scaleX(${item.editState?.flipH ? -1 : 1}) scaleY(${item.editState?.flipV ? -1 : 1})`,
                      filter: item.editState?.filter === 'grayscale' ? 'grayscale(100%)' : 'none'
                    }}
                  />
                </div>

                {/* Footer Controls */}
                <div style={{ padding: '8px 10px', background: '#ffffff', borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.name}
                  </div>
                  <div style={{ fontSize: '0.65rem', color: '#94a3b8', marginBottom: '6px' }}>
                    {item.size}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        disabled={idx === 0}
                        onClick={() => handleReorderImage(idx, idx - 1)}
                        title="Move Left"
                        style={{ padding: '3px 6px', fontSize: '0.7rem', borderRadius: '4px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: idx === 0 ? 'not-allowed' : 'pointer' }}
                      >
                        ←
                      </button>
                      <button
                        disabled={idx === imageItems.length - 1}
                        onClick={() => handleReorderImage(idx, idx + 1)}
                        title="Move Right"
                        style={{ padding: '3px 6px', fontSize: '0.7rem', borderRadius: '4px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: idx === imageItems.length - 1 ? 'not-allowed' : 'pointer' }}
                      >
                        →
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        onClick={() => handleOpenEditor(item)}
                        title="Edit Image"
                        style={{ padding: '4px 8px', fontSize: '0.7rem', borderRadius: '4px', border: '1px solid #10b981', background: '#ecfdf5', color: '#047857', fontWeight: '700', cursor: 'pointer' }}
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => handleDeleteImage(item.id)}
                        title="Delete"
                        style={{ padding: '4px', borderRadius: '4px', border: '1px solid #fecaca', background: '#fef2f2', color: '#ef4444', cursor: 'pointer' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* INDIVIDUAL IMAGE EDITOR MODAL */}
      {editingItem && tempEditState && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(6px)',
          zIndex: 100000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px'
        }}>
          <div style={{
            background: '#ffffff',
            borderRadius: '20px',
            maxWidth: '650px',
            width: '100%',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: '0 20px 40px rgba(0,0,0,0.3)'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '14px 20px',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '800', color: '#0f172a' }}>
                  Edit Image: {editingItem.name}
                </h3>
                <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                  Non-destructive crop, rotate and filters
                </span>
              </div>
              <button
                onClick={() => setEditingItem(null)}
                style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body: Live Canvas Preview */}
            <div style={{
              flex: 1,
              background: '#0f172a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              minHeight: '260px',
              position: 'relative',
              overflow: 'hidden'
            }}>
              {previewCanvasUrl ? (
                <img
                  src={previewCanvasUrl}
                  alt="Processed preview"
                  style={{
                    maxHeight: '280px',
                    maxWidth: '100%',
                    objectFit: 'contain',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
                    borderRadius: '6px'
                  }}
                />
              ) : (
                <span style={{ color: 'white' }}>Rendering preview...</span>
              )}
            </div>

            {/* Modal Controls Toolbar */}
            <div style={{ padding: '16px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0' }}>
              {/* Rotation & Flip */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569', minWidth: '70px' }}>Geometry:</span>
                <button
                  onClick={() => handleUpdateTempEdit({ rotation: ((tempEditState.rotation || 0) - 90 + 360) % 360 })}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '700' }}
                >
                  <RotateCcw size={14} /> Left 90°
                </button>
                <button
                  onClick={() => handleUpdateTempEdit({ rotation: ((tempEditState.rotation || 0) + 90) % 360 })}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '700' }}
                >
                  <RotateCw size={14} /> Right 90°
                </button>
                <button
                  onClick={() => handleUpdateTempEdit({ flipH: !tempEditState.flipH })}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '700' }}
                >
                  Flip Horizontal
                </button>
                <button
                  onClick={() => handleUpdateTempEdit({ flipV: !tempEditState.flipV })}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '700' }}
                >
                  Flip Vertical
                </button>
              </div>

              {/* Filters */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569', minWidth: '70px' }}>Filter:</span>
                {[
                  { id: 'none', label: 'Original' },
                  { id: 'grayscale', label: 'Grayscale' },
                  { id: 'bw', label: 'B&W Document' },
                  { id: 'auto', label: 'Auto Enhance' }
                ].map(f => (
                  <button
                    key={f.id}
                    onClick={() => handleUpdateTempEdit({ filter: f.id })}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      border: tempEditState.filter === f.id ? '1.5px solid #10b981' : '1px solid #cbd5e1',
                      background: tempEditState.filter === f.id ? '#ecfdf5' : '#ffffff',
                      color: tempEditState.filter === f.id ? '#047857' : '#334155',
                      cursor: 'pointer',
                      fontSize: '0.75rem',
                      fontWeight: '700'
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Sliders: Brightness & Contrast */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: '700', color: '#475569' }}>
                    <span>Brightness</span>
                    <span>{tempEditState.brightness}%</span>
                  </div>
                  <input
                    type="range"
                    min="50"
                    max="180"
                    value={tempEditState.brightness}
                    onChange={(e) => handleUpdateTempEdit({ brightness: parseInt(e.target.value, 10) })}
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: '700', color: '#475569' }}>
                    <span>Contrast</span>
                    <span>{tempEditState.contrast}%</span>
                  </div>
                  <input
                    type="range"
                    min="50"
                    max="180"
                    value={tempEditState.contrast}
                    onChange={(e) => handleUpdateTempEdit({ contrast: parseInt(e.target.value, 10) })}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {/* Footer Save / Cancel */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  onClick={() => setEditingItem(null)}
                  style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontWeight: '700', fontSize: '0.8rem' }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveEdit}
                  style={{ padding: '8px 20px', borderRadius: '10px', border: 'none', background: '#10b981', color: 'white', cursor: 'pointer', fontWeight: '800', fontSize: '0.8rem', boxShadow: '0 4px 10px rgba(16, 185, 129, 0.3)' }}
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. A4 LAYOUT CONFIGURATION */}
      {currentStep === 'layout' && (
        <div style={{ background: '#ffffff', borderRadius: '20px', border: '1.5px solid #e2e8f0', padding: '24px', boxShadow: '0 4px 20px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: '#0f172a' }}>
                Select Page Layout & Formatting
              </h3>
              <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b' }}>
                Standard ISO A4 (210 × 297 mm) layout configurations
              </p>
            </div>
            <button
              onClick={() => setCurrentStep('editor')}
              style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '700' }}
            >
              ← Back to Gallery
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px', marginBottom: '24px' }}>
            {LAYOUT_OPTIONS.map(opt => (
              <div
                key={opt.id}
                onClick={() => setSelectedLayout(opt.id)}
                style={{
                  padding: '16px',
                  borderRadius: '14px',
                  border: selectedLayout === opt.id ? '2.5px solid #10b981' : '1.5px solid #e2e8f0',
                  background: selectedLayout === opt.id ? '#f0fdf4' : '#ffffff',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ fontWeight: '800', fontSize: '0.95rem', color: '#0f172a' }}>{opt.name}</span>
                  {selectedLayout === opt.id && <CheckCircle2 size={18} color="#10b981" />}
                </div>
                <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b', lineHeight: 1.4 }}>
                  {opt.desc}
                </p>
              </div>
            ))}
          </div>

          {/* Orientation & Quality */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '24px', padding: '16px', background: '#f8fafc', borderRadius: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '6px' }}>
                Sheet Orientation:
              </label>
              <div style={{ display: 'flex', gap: '8px' }}>
                {['portrait', 'landscape'].map(o => (
                  <button
                    key={o}
                    onClick={() => setOrientation(o)}
                    style={{
                      flex: 1,
                      padding: '8px',
                      borderRadius: '8px',
                      border: orientation === o ? '1.5px solid #10b981' : '1px solid #cbd5e1',
                      background: orientation === o ? '#ffffff' : '#f1f5f9',
                      fontWeight: '700',
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      textTransform: 'capitalize'
                    }}
                  >
                    {o}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '6px' }}>
                Output Quality:
              </label>
              <div style={{ display: 'flex', gap: '8px' }}>
                {['original', 'high', 'standard'].map(q => (
                  <button
                    key={q}
                    onClick={() => setQualityMode(q)}
                    style={{
                      flex: 1,
                      padding: '8px',
                      borderRadius: '8px',
                      border: qualityMode === q ? '1.5px solid #10b981' : '1px solid #cbd5e1',
                      background: qualityMode === q ? '#ffffff' : '#f1f5f9',
                      fontWeight: '700',
                      fontSize: '0.78rem',
                      cursor: 'pointer',
                      textTransform: 'capitalize'
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              disabled={isGeneratingPdf}
              onClick={handleGeneratePdf}
              style={{
                background: '#10b981',
                color: '#ffffff',
                border: 'none',
                padding: '12px 28px',
                borderRadius: '12px',
                fontWeight: '900',
                fontSize: '0.95rem',
                cursor: isGeneratingPdf ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)'
              }}
            >
              {isGeneratingPdf ? 'Generating 300 DPI PDF...' : 'Generate A4 PDF Preview →'}
            </button>
          </div>
        </div>
      )}

      {/* 4. PDF PREVIEW STEP */}
      {currentStep === 'preview' && (
        <div style={{ background: '#ffffff', borderRadius: '20px', border: '1.5px solid #e2e8f0', padding: '24px', boxShadow: '0 4px 20px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: '#0f172a' }}>
                A4 Document Ready
              </h3>
              <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b' }}>
                Total: {totalDocumentPages} pages • Standard ISO A4 (210 × 297 mm)
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              {uploadMode === 'images' && (
                <button
                  onClick={() => setCurrentStep('layout')}
                  style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer', fontSize: '0.78rem', fontWeight: '700' }}
                >
                  Adjust Layout
                </button>
              )}
              <button
                onClick={() => setCurrentStep('setup')}
                style={{
                  background: '#10b981',
                  color: 'white',
                  border: 'none',
                  padding: '8px 20px',
                  borderRadius: '10px',
                  fontWeight: '800',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                Continue to Print Setup <ArrowRight size={16} />
              </button>
            </div>
          </div>

          {/* Embedded PDF Preview Frame */}
          <div style={{
            height: '420px',
            background: '#f8fafc',
            borderRadius: '14px',
            overflow: 'hidden',
            border: '1.5px solid #cbd5e1',
            marginBottom: '20px'
          }}>
            <iframe
              src={uploadedPdf ? uploadedPdf.dataUrl : generatedPdf?.dataUrl}
              title="A4 Print Preview"
              style={{ width: '100%', height: '100%', border: 'none' }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
              File: {uploadedPdf?.name || `Print_A4_${totalDocumentPages}_Pages.pdf`}
            </span>
            <button
              onClick={() => setCurrentStep('setup')}
              style={{
                background: '#10b981',
                color: 'white',
                border: 'none',
                padding: '10px 24px',
                borderRadius: '12px',
                fontWeight: '900',
                fontSize: '0.9rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              Continue to Print Setup →
            </button>
          </div>
        </div>
      )}

      {/* 5. PRINT SETUP & PRICING BREAKDOWN */}
      {currentStep === 'setup' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px' }}>
          {/* Left Column: Print Configuration */}
          <div style={{ background: '#ffffff', borderRadius: '20px', border: '1.5px solid #e2e8f0', padding: '24px' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '1.1rem', fontWeight: '800', color: '#0f172a' }}>
              Print Settings / அச்சு அமைப்புகள்
            </h3>

            {/* Print Type: Single-Sided vs Front & Back */}
            <div style={{ marginBottom: '18px' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '800', color: '#334155', marginBottom: '8px' }}>
                Print Sides:
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div
                  onClick={() => setPrintType('single')}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    border: printType === 'single' ? '2px solid #10b981' : '1px solid #cbd5e1',
                    background: printType === 'single' ? '#f0fdf4' : '#ffffff',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#0f172a' }}>Single-Sided</div>
                  <div style={{ fontSize: '0.7rem', color: '#64748b' }}>ஒரு பக்கம் மட்டும்</div>
                </div>
                <div
                  onClick={() => setPrintType('duplex')}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    border: printType === 'duplex' ? '2px solid #10b981' : '1px solid #cbd5e1',
                    background: printType === 'duplex' ? '#f0fdf4' : '#ffffff',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#0f172a' }}>Front & Back</div>
                  <div style={{ fontSize: '0.7rem', color: '#64748b' }}>இரு பக்கமும் (Duplex)</div>
                </div>
              </div>
            </div>

            {/* Colour: Black & White vs Colour */}
            <div style={{ marginBottom: '18px' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '800', color: '#334155', marginBottom: '8px' }}>
                Print Colour:
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div
                  onClick={() => setColourType('bw')}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    border: colourType === 'bw' ? '2px solid #10b981' : '1px solid #cbd5e1',
                    background: colourType === 'bw' ? '#f0fdf4' : '#ffffff',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#0f172a' }}>Black & White</div>
                  <div style={{ fontSize: '0.7rem', color: '#64748b' }}>கருப்பு வெள்ளை</div>
                </div>
                <div
                  onClick={() => setColourType('colour')}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    border: colourType === 'colour' ? '2px solid #10b981' : '1px solid #cbd5e1',
                    background: colourType === 'colour' ? '#f0fdf4' : '#ffffff',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#0f172a' }}>Colour</div>
                  <div style={{ fontSize: '0.7rem', color: '#64748b' }}>வண்ண அச்சு</div>
                </div>
              </div>
            </div>

            {/* Total Document Pages Display / Override */}
            <div style={{ marginBottom: '18px', padding: '12px 14px', background: '#f8fafc', borderRadius: '12px', border: '1.5px solid #e2e8f0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span style={{ fontSize: '0.82rem', fontWeight: '800', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FileText size={15} color="#10b981" /> Document Pages (பக்கங்கள்):
                  </span>
                  <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                    {uploadMode === 'pdf' ? 'Auto-calculated from uploaded PDF' : `${imageItems.length} images formatted`}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input
                    type="number"
                    min="1"
                    max="5000"
                    value={totalDocumentPages}
                    onChange={(e) => {
                      const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                      if (uploadedPdf) {
                        setUploadedPdf(prev => ({ ...prev, pageCount: val }));
                      } else if (generatedPdf) {
                        setGeneratedPdf(prev => ({ ...prev, pageCount: val }));
                      }
                    }}
                    style={{
                      width: '85px',
                      padding: '7px 10px',
                      borderRadius: '8px',
                      border: '1.5px solid #10b981',
                      fontWeight: '800',
                      fontSize: '0.95rem',
                      textAlign: 'center',
                      background: '#ffffff',
                      color: '#047857'
                    }}
                  />
                  <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#475569' }}>pages</span>
                </div>
              </div>
            </div>

            {/* Copies & Page Range */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '18px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '6px' }}>
                  Copies (பிரதிகள்):
                </label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={copies}
                  onChange={(e) => setCopies(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: '10px',
                    border: '1.5px solid #cbd5e1',
                    fontWeight: '700',
                    fontSize: '0.9rem'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '6px' }}>
                  Page Range (optional):
                </label>
                <input
                  type="text"
                  placeholder="e.g. 1-3, 5"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: '10px',
                    border: '1.5px solid #cbd5e1',
                    fontSize: '0.85rem'
                  }}
                />
              </div>
            </div>

            {/* Customer Details Form */}
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
              <h4 style={{ margin: '0 0 12px 0', fontSize: '0.95rem', fontWeight: '800', color: '#1e293b' }}>
                Customer Information / விவரங்கள்
              </h4>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <input
                  type="text"
                  placeholder="Full Name *"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  style={{ padding: '10px 14px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '0.85rem' }}
                />
                <input
                  type="tel"
                  placeholder="Mobile Number (10 digits) *"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  style={{ padding: '10px 14px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '0.85rem' }}
                />
                <input
                  type="email"
                  placeholder="Email Address (optional)"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  style={{ padding: '10px 14px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '0.85rem' }}
                />
              </div>
            </div>
          </div>

          {/* Right Column: Pricing & Payment Method */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Price Summary Card */}
            <div style={{ background: '#ffffff', borderRadius: '20px', border: '1.5px solid #e2e8f0', padding: '24px' }}>
              <h3 style={{ margin: '0 0 16px 0', fontSize: '1.1rem', fontWeight: '800', color: '#0f172a' }}>
                Order Summary / கட்டணம்
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#475569' }}>
                  <span>Document Pages:</span>
                  <span style={{ fontWeight: '700', color: '#0f172a' }}>{priceDetails.selectedPagesCount} pages</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#475569' }}>
                  <span>Print Copies:</span>
                  <span style={{ fontWeight: '700', color: '#0f172a' }}>{copies}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#475569' }}>
                  <span>Print Type:</span>
                  <span style={{ fontWeight: '700', color: '#0f172a' }}>{printType === 'single' ? 'Single-Sided' : 'Front & Back (Duplex)'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#475569' }}>
                  <span>Colour:</span>
                  <span style={{ fontWeight: '700', color: '#0f172a' }}>{colourType === 'bw' ? 'Black & White' : 'Colour'}</span>
                </div>

                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px', display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#475569' }}>
                  <span>Total Print Amount:</span>
                  <span style={{ fontWeight: '800', color: '#0f172a' }}>₹{priceDetails.printAmount}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#475569' }}>
                  <span>Service Charge (2%):</span>
                  <span style={{ fontWeight: '800', color: '#0f172a' }}>₹{priceDetails.serviceCharge}</span>
                </div>

                <div style={{
                  borderTop: '2px solid #e2e8f0',
                  paddingTop: '12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <span style={{ fontSize: '1rem', fontWeight: '900', color: '#0f172a' }}>Total Payable:</span>
                  <span style={{ fontSize: '1.4rem', fontWeight: '900', color: '#059669' }}>₹{priceDetails.totalAmount}</span>
                </div>
              </div>

              {/* Payment Method Selector */}
              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '800', color: '#334155', marginBottom: '8px' }}>
                  Select Payment Method:
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div
                    onClick={() => setPaymentMethod('online')}
                    style={{
                      padding: '12px',
                      borderRadius: '12px',
                      border: paymentMethod === 'online' ? '2px solid #10b981' : '1px solid #cbd5e1',
                      background: paymentMethod === 'online' ? '#f0fdf4' : '#ffffff',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    <CreditCard size={20} color="#059669" />
                    <span style={{ fontWeight: '800', fontSize: '0.82rem' }}>UPI / Online</span>
                    <span style={{ fontSize: '0.65rem', color: '#64748b' }}>Razorpay Secure</span>
                  </div>

                  <div
                    onClick={() => setPaymentMethod('cash')}
                    style={{
                      padding: '12px',
                      borderRadius: '12px',
                      border: paymentMethod === 'cash' ? '2px solid #10b981' : '1px solid #cbd5e1',
                      background: paymentMethod === 'cash' ? '#f0fdf4' : '#ffffff',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    <Banknote size={20} color="#d97706" />
                    <span style={{ fontWeight: '800', fontSize: '0.82rem' }}>Pay at Shop</span>
                    <span style={{ fontSize: '0.65rem', color: '#64748b' }}>Cash on Delivery</span>
                  </div>
                </div>
              </div>

              {/* Submit Order Button */}
              <button
                disabled={isSubmittingOrder}
                onClick={handleFinalOrderSubmit}
                style={{
                  width: '100%',
                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                  color: 'white',
                  border: 'none',
                  padding: '14px',
                  borderRadius: '14px',
                  fontWeight: '900',
                  fontSize: '1rem',
                  cursor: isSubmittingOrder ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)'
                }}
              >
                {isSubmittingOrder ? 'Processing Print Order...' : `Confirm & Submit (₹${priceDetails.totalAmount}) →`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. ORDER CONFIRMATION / SUCCESS */}
      {currentStep === 'success' && completedOrder && (
        <div style={{
          background: '#ffffff',
          borderRadius: '24px',
          border: '1.5px solid #e2e8f0',
          padding: '32px 24px',
          maxWidth: '560px',
          margin: '0 auto',
          textAlign: 'center',
          boxShadow: '0 10px 30px rgba(0,0,0,0.06)'
        }}>
          <div style={{
            width: '68px',
            height: '68px',
            borderRadius: '50%',
            background: '#ecfdf5',
            color: '#10b981',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px auto'
          }}>
            <CheckCircle2 size={40} />
          </div>

          <h2 style={{ fontSize: '1.4rem', fontWeight: '900', color: '#0f172a', margin: '0 0 6px 0' }}>
            Print Order Confirmed!
          </h2>
          <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '0 0 20px 0' }}>
            உங்கள் அச்சு கோரிக்கை வெற்றிகரமாக பதிவு செய்யப்பட்டது!
          </p>

          <div style={{
            background: '#f8fafc',
            borderRadius: '16px',
            padding: '16px',
            border: '1px solid #e2e8f0',
            textAlign: 'left',
            marginBottom: '24px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '0.85rem' }}>
              <span style={{ color: '#64748b' }}>Order ID:</span>
              <span style={{ fontWeight: '800', color: '#0f172a' }}>{completedOrder.orderId}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '0.85rem' }}>
              <span style={{ color: '#64748b' }}>Customer:</span>
              <span style={{ fontWeight: '700', color: '#0f172a' }}>{completedOrder.customerName} ({completedOrder.mobileNumber})</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '0.85rem' }}>
              <span style={{ color: '#64748b' }}>Document:</span>
              <span style={{ fontWeight: '700', color: '#0f172a' }}>{completedOrder.totalPages} pages ({completedOrder.copies} copies)</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '0.85rem' }}>
              <span style={{ color: '#64748b' }}>Print Type:</span>
              <span style={{ fontWeight: '700', color: '#0f172a' }}>{completedOrder.printType} • {completedOrder.colourType}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '0.85rem' }}>
              <span style={{ color: '#64748b' }}>Payment:</span>
              <span style={{ fontWeight: '800', color: completedOrder.paymentStatus === 'Paid' ? '#059669' : '#d97706' }}>
                {completedOrder.paymentStatus} ({completedOrder.paymentMethod})
              </span>
            </div>
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', fontSize: '0.95rem' }}>
              <span style={{ fontWeight: '800', color: '#0f172a' }}>Total Amount:</span>
              <span style={{ fontWeight: '900', color: '#059669' }}>₹{completedOrder.totalAmount}</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={() => window.print()}
              style={{
                padding: '10px 18px',
                borderRadius: '10px',
                border: '1.5px solid #cbd5e1',
                background: '#ffffff',
                fontWeight: '700',
                fontSize: '0.85rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Printer size={16} /> Print Receipt
            </button>
            <button
              onClick={() => {
                setTrackQuery(completedOrder.orderId);
                setCurrentStep('tracker');
              }}
              style={{
                padding: '10px 22px',
                borderRadius: '10px',
                border: 'none',
                background: '#10b981',
                color: 'white',
                fontWeight: '800',
                fontSize: '0.85rem',
                cursor: 'pointer'
              }}
            >
              Track Order Status →
            </button>
          </div>
        </div>
      )}

      {/* 7. ORDER TRACKER VIEW */}
      {currentStep === 'tracker' && (
        <div style={{ background: '#ffffff', borderRadius: '20px', border: '1.5px solid #e2e8f0', padding: '24px' }}>
          <div style={{ marginBottom: '20px' }}>
            <h3 style={{ margin: '0 0 6px 0', fontSize: '1.15rem', fontWeight: '800', color: '#0f172a' }}>
              Check Print Order Status / நிலை சரிபார்
            </h3>
            <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748b' }}>
              Enter your Order ID (e.g. ORD-202611-1234) or your registered Mobile Number.
            </p>
          </div>

          <form onSubmit={handleTrackSearch} style={{ display: 'flex', gap: '10px', marginBottom: '24px' }}>
            <input
              type="text"
              placeholder="Enter Order ID or Mobile Number..."
              value={trackQuery}
              onChange={(e) => setTrackQuery(e.target.value)}
              style={{
                flex: 1,
                padding: '12px 16px',
                borderRadius: '12px',
                border: '1.5px solid #cbd5e1',
                fontSize: '0.9rem'
              }}
            />
            <button
              type="submit"
              style={{
                background: '#10b981',
                color: 'white',
                border: 'none',
                padding: '12px 24px',
                borderRadius: '12px',
                fontWeight: '800',
                fontSize: '0.9rem',
                cursor: 'pointer'
              }}
            >
              Search
            </button>
          </form>

          {hasSearched && (
            <div>
              {trackedOrders.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '30px', color: '#64748b' }}>
                  No matching orders found. Please verify your Order ID or mobile number.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {trackedOrders.map(order => (
                    <div
                      key={order.orderId}
                      style={{
                        padding: '16px',
                        borderRadius: '14px',
                        border: '1.5px solid #e2e8f0',
                        background: '#f8fafc',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '10px'
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontWeight: '800', fontSize: '0.95rem', color: '#0f172a' }}>{order.orderId}</span>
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
                        </div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>
                          {order.customerName} • {order.totalPages} pages ({order.copies} copies) • {order.printType} • ₹{order.totalAmount}
                        </div>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <span style={{
                          fontSize: '0.75rem',
                          fontWeight: '800',
                          color: order.paymentStatus === 'Paid' ? '#059669' : '#dc2626'
                        }}>
                          Payment: {order.paymentStatus}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

    </div>
  );
}
