/**
 * Audit & Stock Report PDF Exporter (Stok 1-per-1 per Ukuran Lensa)
 * Uses jsPDF + jspdf-autotable (CDN) with automatic window.print() fallback when offline.
 */

import { formatDiopter, sortLensesByPower } from './store.js';

export function exportAuditToPDF(store) {
  const { lenses, auditLogs, settings } = store.state;
  const nowStr = new Date().toLocaleString('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short'
  });

  const jsPDFCtor = window.jspdf?.jsPDF;
  if (!jsPDFCtor) {
    window.print();
    return { method: 'print' };
  }

  const doc = new jsPDFCtor({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const company = settings.companyName || 'MedikaOpt — Stok Lensa Optik';

  // Header Banner
  doc.setFillColor(13, 148, 136);
  doc.rect(0, 0, 297, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(company, 14, 12);

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Laporan Audit Stok Lensa 1-per-1 per Ukuran & Riwayat Keluar-Masuk  |  Dicetak: ${nowStr}`, 14, 19);

  // 1. Rekap Stok Lensa 1-per-1
  doc.setTextColor(7, 41, 40);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Daftar Stok Lensa per Ukuran', 14, 35);

  const sorted = sortLensesByPower(lenses);
  const stockBody = sorted.map((l) => {
    const qty = Number(l.stock) || 0;
    const st = store.getStockStatus(qty);
    const typeLabel = l.side ? `${l.type} (${l.side})` : l.type;
    return [
      typeLabel,
      (l.features || []).join(', '),
      formatDiopter(l.sph),
      formatDiopter(l.cyl),
      l.type === 'SV' ? '-' : formatDiopter(l.add),
      `${qty}pcs`,
      st.label
    ];
  });

  doc.autoTable({
    startY: 38,
    head: [['Jenis', 'Fitur', 'SPH', 'CYL', 'ADD', 'Stok', 'Status']],
    body: stockBody,
    theme: 'grid',
    headStyles: { fillColor: [13, 148, 136], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [240, 253, 250] },
    styles: { fontSize: 8.5, cellPadding: 2.4 }
  });

  // 2. Riwayat Keluar-Masuk (Audit Log)
  let nextY = (doc.lastAutoTable?.finalY || 110) + 10;
  if (nextY > 165) {
    doc.addPage();
    nextY = 18;
  }

  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('2. Riwayat Transaksi Keluar-Masuk (Audit Log)', 14, nextY);

  const logBody = auditLogs.slice(0, 60).map((l) => [
    new Date(l.timestamp).toLocaleString('id-ID'),
    l.action,
    `${l.lensName} (${l.lensType || '-'})`,
    l.delta > 0 ? `+${l.delta}` : String(l.delta),
    l.rxSummary || '-'
  ]);

  doc.autoTable({
    startY: nextY + 3,
    head: [['Waktu', 'Aktivitas', 'Lensa', 'Delta', 'Detail Ukuran']],
    body: logBody.length ? logBody : [['-', 'Belum ada riwayat', '-', '-', '-']],
    theme: 'grid',
    headStyles: { fillColor: [77, 124, 15], textColor: 255 },
    styles: { fontSize: 8.2, cellPadding: 2.3 }
  });

  const fileDate = new Date().toISOString().slice(0, 10);
  doc.save(`Laporan-Audit-Stok-Lensa-${fileDate}.pdf`);
  return { method: 'jspdf' };
}
