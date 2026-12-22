import React, { useState, useEffect, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import html2canvas from "html2canvas-pro";
import { jsPDF } from "jspdf";
import { Download, AlertCircle, RefreshCw, Phone, Mail, Globe } from "lucide-react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { formatDateToMMDDYYYY } from "../utils/dateFormat";
import { generateUniversalPDF } from "../utils/pdfGenerator";

const themes: Record<string, any> = {
  white: { 
    bg: "#ffffff", 
    cardBg: "#ffffff",
    text: "#000000", 
    label: "Classic White", 
    border: "#000000",
    rowSeparator: "#e5e7eb",
    accent: "#f5f5f5"
  },
  alabaster: { 
    bg: "#FAF8F5", 
    cardBg: "#fcfbfa",
    text: "#171717", 
    label: "Warm Alabaster (Premium Off-White)", 
    border: "rgba(120, 53, 4, 0.4)",
    rowSeparator: "rgba(120, 53, 4, 0.15)",
    accent: "rgba(254, 243, 199, 0.6)"
  },
  nordic: { 
    bg: "#F0F3F6", 
    cardBg: "#f8f9fa",
    text: "#0f172a", 
    label: "Cool Nordic (Tech-Forward Slate)", 
    border: "rgba(30, 41, 59, 0.4)",
    rowSeparator: "rgba(30, 41, 59, 0.15)",
    accent: "rgba(241, 245, 249, 0.6)"
  },
  sage: { 
    bg: "#F2F5F3", 
    cardBg: "#fbfcfb",
    text: "#022c22", 
    label: "Subtle Sage (Creative Editorial)", 
    border: "rgba(2, 44, 34, 0.3)",
    rowSeparator: "rgba(2, 44, 34, 0.15)",
    accent: "rgba(236, 253, 245, 0.5)"
  },
  classic: { bg: "#ffffff", text: "#171717", border: "#000000", rowSeparator: "#e5e7eb", accent: "#000000" },
  dark: { bg: "#0a0a0a", text: "#f5f5f5", border: "#262626", rowSeparator: "#262626", accent: "#ffffff" },
  warm: { bg: "#fdfbf7", text: "#2c2825", border: "#e8e1d9", rowSeparator: "#e8e1d9", accent: "#d4a373" },
  cool: { bg: "#f8fafc", text: "#0f172a", border: "#e2e8f0", rowSeparator: "#e2e8f0", accent: "#3b82f6" },
  neon: { bg: "#000000", text: "#ffffff", border: "#333333", rowSeparator: "#333333", accent: "#ccff00" },
};
export function InvoiceView() {
  const { uid, id } = useParams<{ uid: string; id: string }>();
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [invoice, setInvoice] = useState<any>(null);
  const [downloading, setDownloading] = useState(false);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const [sheetHeight, setSheetHeight] = useState(848);

  useEffect(() => {
    const updateScale = () => {
      const container = previewContainerRef.current;
      const sheet = sheetRef.current;
      if (container) {
        const styles = window.getComputedStyle(container);
        const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
        const available = container.clientWidth - padX;
        if (available > 0 && available < 600) {
          setPreviewScale(available / 600);
        } else {
          setPreviewScale(1);
        }
      }
      if (sheet) {
        setSheetHeight(sheet.offsetHeight || 848);
      }
    };

    updateScale();
    const raf = requestAnimationFrame(updateScale);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateScale);
      if (previewContainerRef.current) observer.observe(previewContainerRef.current);
      if (sheetRef.current) observer.observe(sheetRef.current);
    }
    window.addEventListener("resize", updateScale);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", updateScale);
    };
  }, [loading, invoice]);

  useEffect(() => {
    const fetchInvoice = async () => {
      if (!id) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      try {
        if (!uid && id) {
          // Very short link /i/:id
          const docRef = doc(db, "shared_links", id);
          const docSnap = await getDoc(docRef);
          if (docSnap.exists()) {
            const docData = docSnap.data();
            if (docData.type === 'invoice' && docData.data) {
              setInvoice(docData.data);
            } else {
              setNotFound(true);
            }
          } else {
            setNotFound(true);
          }
        } else {
          // Legacy links
          let docId = id;
          if (!id.startsWith('inv_')) {
            docId = 'inv_' + id;
          }
          
          let docRef = doc(db, "users/" + uid + "/agreements/" + docId);
          let docSnap = await getDoc(docRef);
          
          if (!docSnap.exists()) {
            docRef = doc(db, "users/" + uid + "/invoices/" + id);
            try { docSnap = await getDoc(docRef); } catch (e) {}
          }
          
          if (docSnap.exists()) {
            setInvoice(docSnap.data());
          } else {
            setNotFound(true);
          }
        }
      } catch (err) {
        console.error("Error fetching invoice:", err);
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    };
    fetchInvoice();
  }, [uid, id]);

  const handleDownloadPDF = async () => {
    if (downloading) return;
    setDownloading(true);
    
    try {
      const element = document.getElementById("invoice-capture-area");
      if (!element) return;
      
      const theme = invoice.invoiceTheme || "classic";
      const bg = themes[theme]?.bg || '#ffffff';
      const textCol = themes[theme]?.text || '#000000';
      const invoiceNoStr = invoice.invoiceNo || 'report';

      await generateUniversalPDF({
        element,
        filename: `invoice_${invoiceNoStr}.pdf`,
        widthPx: 794,
        minHeightPx: 1123,
        backgroundColor: bg,
        textColor: textCol,
        scale: 2,
        multiPage: false,
      });
    } catch (err) {
      console.error('Failed to generate PDF:', err);
      alert("Failed to download PDF: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setDownloading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 font-body">
        <div className="flex flex-col items-center">
          <RefreshCw className="w-8 h-8 text-neutral-600 animate-spin mb-4" />
          <p className="font-headline font-bold text-xs uppercase tracking-widest text-neutral-500">
            Loading Invoice...
          </p>
        </div>
      </div>
    );
  }

  if (notFound || !invoice) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 font-body p-6">
        <div className="max-w-md w-full bg-white border-2 border-black p-8 text-center neu-shadow-md">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h1 className="font-headline font-black text-xl uppercase tracking-wider mb-2">Invoice Not Found</h1>
          <p className="text-sm text-neutral-600 mb-6">
            The invoice you are looking for does not exist or has been removed.
          </p>
        </div>
      </div>
    );
  }

  const invoiceTheme = invoice.invoiceTheme || "alabaster";
  const invoiceTypography = invoice.invoiceTypography || "modern";
  const logoImage = invoice.logoImage || null;
  const logoImageScale = invoice.logoImageScale ?? 100;
  const brandNamePart1 = invoice.brandNamePart1 ?? "lorem";
  const brandNamePart2 = invoice.brandNamePart2 ?? "ipsum.";
  const billedToName = invoice.billedToName || "";
  const billedToEmail = invoice.billedToEmail || "";
  const invoiceDate = invoice.invoiceDate || "";
  const invoiceNo = invoice.invoiceNo || "";
  const items = invoice.items || [];
  const currencySymbol = invoice.currencySymbol || "$";
  const totalAmount = items.reduce((sum: number, item: any) => sum + (Number(item.price) || 0), 0);
  const paymentDetails = invoice.paymentDetails || "";
  const exactTerms = invoice.exactTerms ?? "";
  const signatureImage = invoice.signatureImage || null;
  const signatureImageScale = invoice.signatureImageScale ?? 100;
  const signatureWritten = invoice.signatureWritten || "";
  const signatureFontClass = invoice.signatureFontClass || "font-signature-2";
  const signatureName = invoice.signatureName || "";
  const thankYouMessage = invoice.thankYouMessage || "THANK YOU FOR YOUR BUSINESS";
  const phone = invoice.phone || "";
  const email = invoice.email || "";
  const website = invoice.website || "";

  const formatDateForPDF = (dateStr: string) => {
    return formatDateToMMDDYYYY(dateStr);
  };

  return (
    <div className="min-h-screen bg-white font-body flex flex-col items-center">
      
      {/* Top Action Bar */}
      <div className="w-full bg-white border-b border-neutral-200 p-3 sm:p-4 sticky top-0 z-50 shadow-sm flex items-center justify-between gap-2 lg:px-12">
        <div className="font-headline font-black text-xs sm:text-sm uppercase tracking-widest flex items-center gap-2 truncate min-w-0">
          {logoImage ? "INVOICE DOCUMENT" : (brandNamePart1?.toUpperCase() === "LOREM" ? "INVOICE DOCUMENT" : <>{brandNamePart1} <span className="text-neutral-400">{brandNamePart2}</span></>)}
        </div>
        <button 
          onClick={handleDownloadPDF}
          disabled={downloading}
          className="px-3 sm:px-4 py-2 bg-black text-white font-headline font-bold text-[11px] sm:text-xs uppercase tracking-widest border-2 border-black flex items-center gap-2 hover:bg-neutral-800 transition-colors disabled:opacity-50 shrink-0"
        >
          {downloading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {downloading ? "Generating..." : "Download PDF"}
        </button>
      </div>

      {/* Invoice Document Canvas Paper Outer Container */}
      <div
        ref={previewContainerRef}
        className={`w-full max-w-[850px] px-2.5 py-4 sm:p-6 md:p-8 mx-auto flex-1 flex justify-center items-start ${previewScale < 1 ? "overflow-x-hidden" : "overflow-x-auto"}`}
      >
        <div
          style={
            previewScale < 1
              ? {
                  width: `${Math.round(600 * previewScale)}px`,
                  height: `${Math.round(sheetHeight * previewScale)}px`,
                  flexShrink: 0,
                }
              : undefined
          }
        >
        {/* The sheet element captured inside screenshot/pdf - Exact 1:1 Studio Preview */}
        <div 
          ref={sheetRef}
          id="invoice-capture-area"
          className="px-8 pt-8 pb-8 shadow-lg border-2 w-[600px] min-h-[848px] shrink-0 flex flex-col justify-between transition-colors duration-150 relative overflow-hidden"
          style={{ 
            ...(previewScale < 1
              ? { transform: `scale(${previewScale})`, transformOrigin: "top left" }
              : {}),
            borderColor: (themes[invoiceTheme] || themes.white).border,
            backgroundColor: (themes[invoiceTheme] || themes.white).bg,
            color: (themes[invoiceTheme] || themes.white).text,
            '--font-headline-family': invoiceTypography === 'modern' ? "'Space Grotesk', sans-serif" :
                                     invoiceTypography === 'classic' ? "'Inter', sans-serif" :
                                     invoiceTypography === 'tech' ? "'Sora', sans-serif" :
                                     "'Plus Jakarta Sans', sans-serif",
            '--font-body-family': invoiceTypography === 'modern' ? "'Plus Jakarta Sans', sans-serif" :
                                 invoiceTypography === 'classic' ? "'Inter', sans-serif" :
                                 invoiceTypography === 'tech' ? "'Sora', sans-serif" :
                                 "'Plus Jakarta Sans', sans-serif"
          } as React.CSSProperties}
        >
          {/* Subtle creative background geometric framing element (designed digitally) */}
          <div className="absolute inset-0 border-8 border-white/40 pointer-events-none" />

          <div className="flex flex-col">
            
            {/* 1. Header Box Section */}
            <div 
              className="flex justify-between items-center pb-4" 
              style={{ borderColor: (themes[invoiceTheme] || themes.white).border }}
            >
              
              {/* Brand logo container */}
              <div className="min-h-[48px] flex items-center">
                {logoImage ? (
                  <div style={{ width: `${Math.round(160 * ((logoImageScale || 100) / 100))}px`, maxWidth: '320px', display: "flex", justifyContent: "flex-start" }}>
                    <img 
                      src={logoImage} 
                      alt="Brand Custom Logo" 
                      style={{ 
                        maxHeight: `${Math.round(64 * ((logoImageScale || 100) / 100))}px`,
                        maxWidth: '100%',
                        objectFit: 'contain'
                      }} 
                      referrerPolicy="no-referrer"
                    />
                  </div>
                ) : (
                  <div className="text-left font-sans select-none tracking-tight" style={{ lineHeight: "1" }}>
                    <div className="font-headline font-bold uppercase tracking-tight" style={{ color: "#262626", fontSize: "22px" }}>
                      {brandNamePart1}
                    </div>
                    <div className="font-headline font-bold uppercase tracking-tight mt-0.5" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: "26px" }}>
                      {brandNamePart2}
                    </div>
                  </div>
                )}
              </div>
              
              {/* LARGE INVOICE WORD IN BRAND FONT */}
              <div>
                <h1 
                  className="tracking-tight font-black font-headline leading-none uppercase text-right select-none pr-1"
                  style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: "44px" }}
                >
                  INVOICE
                </h1>
              </div>

            </div>

            {/* 2. Billing & Meta information block */}
            <div className="grid grid-cols-2 pt-6 pb-6" style={{ fontSize: "18px" }}>
              
              {/* Left Column: Billed To / Recipient */}
              <div className="space-y-1 min-w-0">
                <p className="font-headline font-bold tracking-widest uppercase" style={{ color: "#737373", fontSize: "11px" }}>
                  BILLED TO:
                </p>
                <p className="font-headline font-black tracking-tight leading-tight" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: "24px" }}>
                  {billedToName}
                </p>
                <p className="font-body font-medium tracking-tight truncate leading-tight" style={{ color: "#525252", fontSize: "16px" }}>
                  {billedToEmail}
                </p>
              </div>

              {/* Right Column: Meta (Date / Invoice No) in Brand style */}
              <div className="text-right flex flex-col justify-between h-full space-y-4">
                <div className="space-y-0.5">
                  <p className="font-headline font-bold tracking-widest text-[#5e5e5e] uppercase" style={{ fontSize: "11px" }}>
                    DATE:
                  </p>
                  <p className="font-headline font-bold tracking-tight" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: "17px" }}>
                    {formatDateForPDF(invoiceDate)}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="font-headline font-bold tracking-widest text-[#5e5e5e] uppercase" style={{ fontSize: "11px" }}>
                    INVOICE NO.
                  </p>
                  <p className="font-headline font-black tracking-tight pr-0.5" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: "18px" }}>
                    {invoiceNo}
                  </p>
                </div>
              </div>

            </div>

            {/* 3. Description Table list formatted in brand fonts */}
            <div className="mt-2 text-left">
              {/* Table Header Bar using brand font */}
              <div 
                className="grid grid-cols-12 py-2 border-t-[3px] border-b-[3px] font-headline font-bold tracking-widest uppercase"
                style={{ borderColor: (themes[invoiceTheme] || themes.white).border, color: (themes[invoiceTheme] || themes.white).text, fontSize: "18px" }}
              >
                <div className="col-span-10 text-left">
                  DESCRIPTION
                </div>
                <div className="col-span-2 text-right">
                  PRICE
                </div>
              </div>

              {/* Rows content list, crafted in brand style with good spacing between items */}
              <div className="" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: items.length > 6 ? "11px" : items.length > 4 ? "13px" : items.length > 3 ? "15px" : "18px" }}>
                {items.map((item: any, index: number) => (
                  <div 
                    key={item.id || index} 
                    className={`grid grid-cols-12 ${items.length > 6 ? 'py-1.5' : items.length > 4 ? 'py-2.5' : items.length > 2 ? 'py-3.5' : 'py-4.5'} leading-tight items-start`}
                    style={{ borderTop: index > 0 ? `1px solid ${(themes[invoiceTheme] || themes.white).rowSeparator}` : "none" }}
                  >
                    <div className="col-span-10 pr-4 flex items-center">
                      <p className="font-headline font-bold tracking-tight leading-snug flex-wrap break-words" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: items.length > 6 ? "11px" : items.length > 4 ? "13px" : items.length > 3 ? "15px" : "18px" }}>
                        {item.title || item.name}
                      </p>
                    </div>
                    <div className="col-span-2 text-right font-headline font-black whitespace-nowrap" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: items.length > 6 ? "11px" : items.length > 4 ? "13px" : items.length > 3 ? "15px" : "18px" }}>
                      {currencySymbol}{(Number(item.price) || 0).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Controlled spacing between items list and total container - proportional and balanced */}
          <div 
            className="w-full flex-1 shrink-0"
            style={{
              minHeight: items.length > 5 ? '16px' : items.length > 3 ? '24px' : '36px',
              maxHeight: items.length > 5 ? '32px' : items.length > 3 ? '60px' : '90px'
            }}
          />

          {/* 4. Terms, total sums and signature */}
          <div 
            className="pt-2 flex flex-col justify-between items-stretch relative"
            style={{ borderTop: `2px solid ${(themes[invoiceTheme] || themes.white).border}` }}
          >
                
            {/* Total summary Row in Brand Space Grotesk */}
            <div className="flex justify-end items-center mb-2">
              <div className="text-right">
                <span className="font-headline font-black tracking-wider mr-2 uppercase" style={{ color: "#737373", fontSize: "16px" }}>
                  TOTAL
                </span>
                <span className="font-headline font-black pl-1" style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: items.length > 4 ? "24px" : "32px" }}>
                  {currencySymbol}{totalAmount.toLocaleString()}
                </span>
              </div>
            </div>

            {/* Terms and conditions signature split */}
            <div className="grid grid-cols-12 gap-4 items-end mt-4">
              
              {/* Left block for editable TERMS */}
              <div className="col-span-8 text-left leading-relaxed pr-2 space-y-4">
                {paymentDetails && (
                  <div>
                    <p className="font-headline font-black uppercase tracking-wider mb-1" style={{ color: "#1a1c1c", fontSize: items.length > 4 ? "12px" : "16px" }}>
                      PAYMENT DETAILS:
                    </p>
                    <p className="leading-relaxed font-semibold font-body whitespace-pre-wrap" style={{ color: "#262626", fontSize: items.length > 4 ? "12px" : "16px" }}>
                      {paymentDetails}
                    </p>
                  </div>
                )}
                {exactTerms && exactTerms.trim() ? (
                  <div>
                    <p className="font-headline font-black uppercase tracking-wider mb-0.5" style={{ color: "#1a1c1c", fontSize: "13px" }}>
                      TERMS:
                    </p>
                    <p className="leading-normal font-semibold font-body whitespace-pre-wrap" style={{ color: "#262626", fontSize: "10px" }}>
                      {exactTerms}
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Right block for SIGNATURE */}
              <div className="col-span-4 text-right flex flex-col items-end justify-end">
                
                {signatureImage ? (
                  <div className="flex justify-end mb-1 pr-2">
                    <img 
                      src={signatureImage} 
                      alt="Signature" 
                      style={{ 
                        width: `${(signatureImageScale || 100) * 0.8}px`,
                        height: "auto",
                        maxWidth: "100%",
                        objectFit: 'contain'
                      }} 
                      referrerPolicy="no-referrer"
                    />
                  </div>
                ) : signatureWritten ? (
                  <div className="min-h-10 flex items-center justify-end select-none pr-2">
                    <span 
                      className="font-normal leading-none pr-1"
                      style={{ 
                        color: "#262626",
                        fontSize: `${Math.round(30 * ((signatureImageScale || 100) / 100))}px`,
                        fontFamily: 
                          signatureFontClass === "font-signature-1" ? "'Amsterdam One', 'Amsterdam', 'Amsterdam-One', cursive" :
                          signatureFontClass === "font-signature-2" ? "'Caveat', cursive" :
                          signatureFontClass === "font-signature-3" ? "'Monsieur La Doulaise', cursive" :
                          "'Meow Script', cursive"
                      }}
                    >
                      {signatureWritten}
                    </span>
                  </div>
                ) : null}

                {/* Typed capital Name */}
                <p 
                  className="font-headline font-bold tracking-widest uppercase w-32 pt-1 text-center"
                  style={{ borderTop: "1px solid #d4d4d4", color: "#1a1c1c", fontSize: "16px" }}
                >
                  {signatureName}
                </p>

              </div>

            </div>

          </div>

          {/* Controlled spacing between payment details and thank you footer - proportional and balanced */}
          <div 
            className="w-full flex-1 shrink-0"
            style={{
              minHeight: items.length > 5 ? '20px' : items.length > 3 ? '32px' : '48px',
              maxHeight: items.length > 5 ? '40px' : items.length > 3 ? '80px' : '110px'
            }}
          />

          {/* 5. THANK YOU FOR YOUR BUSINESS block - positioned cleanly above uniform bottom padding */}
          <div className="text-center space-y-3 shrink-0">
            
            {/* Thank you phrase */}
            <h2 
              className="font-headline font-black tracking-tight uppercase leading-none select-none whitespace-nowrap overflow-hidden text-ellipsis"
              style={{ color: (themes[invoiceTheme] || themes.white).text, fontSize: "32px" }}
            >
              {thankYouMessage}
            </h2>

            {/* Footer contact channels row */}
            <div 
              id="footer-contact-row"
              className="flex flex-row flex-wrap items-center justify-center gap-x-4 gap-y-2 w-full mx-auto font-bold font-headline uppercase tracking-wide"
              style={{ color: "#262626", fontSize: "13px" }}
            >
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Phone size={16} className="w-4 h-4 shrink-0" style={{ color: (themes[invoiceTheme] || themes.white).text }} strokeWidth={2.5} />
                <span className="translate-y-[1px]">{phone}</span>
              </span>
              <span className="flex items-center gap-1.5 whitespace-nowrap lowercase">
                <Mail size={16} className="w-4 h-4 shrink-0" style={{ color: (themes[invoiceTheme] || themes.white).text }} strokeWidth={2.5} />
                <span className="translate-y-[1px]">{email}</span>
              </span>
              <span className="flex items-center gap-1.5 whitespace-nowrap lowercase">
                <Globe size={16} className="w-4 h-4 shrink-0" style={{ color: (themes[invoiceTheme] || themes.white).text }} strokeWidth={2.5} />
                <span className="translate-y-[1px]">{website}</span>
              </span>
            </div>

          </div>

        </div>
        </div>
      </div>
    </div>
  );
}

