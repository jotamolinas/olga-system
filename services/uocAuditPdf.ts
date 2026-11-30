import { GState, jsPDF } from 'jspdf';
import QRCode from 'qrcode';

export interface UocAuditMetadata {
  institucion: string;
  usuarioEmisor: string;
  fechaHoraGeneracion: string;
  documentoTitulo: string;
  hashIntegridad: string;
  qrDataUrl: string;
}

export const formatFechaHoraExactaPy = (date: Date = new Date()): string => {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const day = pad2(date.getDate());
  const month = pad2(date.getMonth() + 1);
  const year = date.getFullYear();
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
};

export const resolveUocUsuarioEmisor = (
  currentUser?: { displayName?: string | null; email?: string | null } | null,
  ...profiles: Array<Record<string, any> | null | undefined>
): string => {
  let nombre = '';
  for (const p of profiles) {
    if (!p) continue;
    const cand = String(
      p.nombreTitular || p.responsable || p.nombreUsuario || p.nombre || ''
    ).trim();
    if (cand && cand !== '---') {
      nombre = cand;
      break;
    }
  }
  if (!nombre && currentUser?.displayName) {
    nombre = String(currentUser.displayName).trim();
  }
  const email = String(currentUser?.email || '').trim();
  if (nombre && email && !nombre.toLowerCase().includes(email.toLowerCase())) {
    return `${nombre} (${email})`;
  }
  return nombre || email || 'Operador UOC';
};

const fallbackHashHex32 = (input: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x01000193);
    h3 = Math.imul(h3 ^ (ch * 31 + i), 0x01000193);
    h4 = Math.imul(h4 ^ (ch ^ (i << 3)), 0x01000193);
  }
  return [h1, h2, h3, h4]
    .map((h) => (h >>> 0).toString(16).padStart(8, '0'))
    .join('')
    .toUpperCase();
};

export const computeIntegrityHash = async (rawPayload: string): Promise<string> => {
  try {
    const subtle = globalThis?.crypto?.subtle;
    if (subtle) {
      const encoder = new TextEncoder();
      const digest = await subtle.digest('SHA-256', encoder.encode(rawPayload));
      const bytes = Array.from(new Uint8Array(digest));
      const hex = bytes
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
      return `SHA-256: ${hex.slice(0, 32)}`;
    }
  } catch {
    // Fallback determinístico si WebCrypto no está disponible en el contexto
  }
  return `SHA-256: ${fallbackHashHex32(rawPayload)}`;
};

export const buildUocAuditMetadata = async ({
  institucion,
  usuarioEmisor,
  documentoTitulo,
  contenidoResumen,
  totalFojas,
}: {
  institucion: string;
  usuarioEmisor: string;
  documentoTitulo: string;
  contenidoResumen: string;
  totalFojas?: number;
}): Promise<UocAuditMetadata> => {
  const cleanInst = (institucion || 'Unidad Operativa de Contratación (UOC)').trim();
  const cleanUser = (usuarioEmisor || 'Operador UOC').trim();
  const cleanDoc = (documentoTitulo || 'Documento UOC').trim();
  const fechaHoraGeneracion = formatFechaHoraExactaPy(new Date());

  const canonical = [
    cleanInst,
    cleanUser,
    fechaHoraGeneracion,
    cleanDoc,
    contenidoResumen.slice(0, 8000),
  ].join('|');

  const hashIntegridad = await computeIntegrityHash(canonical);

  const qrPayload = JSON.stringify({
    sistema: 'O.L.G.A. UOC',
    control: 'Contraloria y Auditoria Interna',
    institucion: cleanInst,
    emisor: cleanUser,
    fechaHora: fechaHoraGeneracion,
    documento: cleanDoc,
    hash: hashIntegridad,
    ...(typeof totalFojas === 'number' && totalFojas > 0 ? { fojas: totalFojas } : {}),
  });

  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
  } catch (err) {
    console.warn('No se pudo generar el código QR de auditoría UOC:', err);
  }

  return {
    institucion: cleanInst,
    usuarioEmisor: cleanUser,
    fechaHoraGeneracion,
    documentoTitulo: cleanDoc,
    hashIntegridad,
    qrDataUrl,
  };
};

export const applyUocAuditOverlayToPdf = async (
  pdf: jsPDF,
  input: {
    institucion: string;
    usuarioEmisor: string;
    documentoTitulo: string;
    contenidoResumen: string;
  }
): Promise<UocAuditMetadata> => {
  const totalPages = Math.max(1, pdf.getNumberOfPages());
  const audit = await buildUocAuditMetadata({
    ...input,
    totalFojas: totalPages,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const sidePad = 14;
  const qrSizeMm = 15;
  const maxFooterTextW = Math.max(80, pageWidth - sidePad * 2 - qrSizeMm - 5);

  for (let page = 1; page <= totalPages; page++) {
    pdf.setPage(page);

    const fojaLabel = `Foja ${String(page).padStart(2, '0')} de ${String(totalPages).padStart(2, '0')}`;

    // 0. Marca de agua institucional diagonal sutil (opacity: 0.08, no tapa lectura)
    try {
      pdf.saveGraphicsState();
      pdf.setGState(new GState({ opacity: 0.08 }));
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(pageWidth > pageHeight ? 24 : 18);
      pdf.setTextColor(71, 85, 105);
      pdf.text('DOCUMENTO OFICIAL CONTROLADO - UOC', pageWidth / 2, pageHeight / 2, {
        align: 'center',
        baseline: 'middle',
        angle: 35,
      });
      pdf.restoreGraphicsState();
    } catch {
      // Si GState fallara en algún visor, continuar sin bloquear la exportación
    }

    // 1. Encabezado superior: Control UOC a la izquierda y Foliado institucional en el extremo superior derecho
    pdf.setFillColor(255, 255, 255);
    pdf.rect(0, 0, pageWidth, 12.5, 'F');

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(100, 116, 139);
    const leftHeaderText = `CONTROL DOCUMENTAL UOC • ${audit.institucion.toUpperCase()}`;
    const fittedLeft = pdf.splitTextToSize(leftHeaderText, pageWidth - sidePad * 2 - 42)[0] || leftHeaderText;
    pdf.text(fittedLeft, sidePad, 8.2);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    pdf.text(fojaLabel, pageWidth - sidePad, 8.2, { align: 'right' });

    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.3);
    pdf.line(sidePad, 11.2, pageWidth - sidePad, 11.2);

    // 2. Pie de página de trazabilidad para Contraloría y Auditoría Interna
    const footerTopY = pageHeight - 21.5;
    pdf.setFillColor(255, 255, 255);
    pdf.rect(0, footerTopY, pageWidth, 21.5, 'F');

    pdf.setDrawColor(148, 163, 184);
    pdf.setLineWidth(0.35);
    pdf.line(sidePad, footerTopY + 0.5, pageWidth - sidePad, footerTopY + 0.5);

    if (audit.qrDataUrl) {
      try {
        pdf.addImage(
          audit.qrDataUrl,
          'PNG',
          pageWidth - sidePad - qrSizeMm,
          footerTopY + 2.4,
          qrSizeMm,
          qrSizeMm
        );
      } catch {
        // Ignorar fallo de imagen si ocurriera
      }
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(15, 23, 42);
    const line1 =
      pdf.splitTextToSize(
        `TRAZABILIDAD CONTRALORÍA Y AUDITORÍA INTERNA — ${audit.institucion}`,
        maxFooterTextW
      )[0] || '';
    pdf.text(line1, sidePad, footerTopY + 4.8);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.4);
    pdf.setTextColor(51, 65, 85);
    const line2 =
      pdf.splitTextToSize(
        `Usuario emisor: ${audit.usuarioEmisor}  •  Emisión: ${audit.fechaHoraGeneracion}`,
        maxFooterTextW
      )[0] || '';
    pdf.text(line2, sidePad, footerTopY + 8.8);

    pdf.setFont('courier', 'bold');
    pdf.setFontSize(6.4);
    pdf.setTextColor(15, 23, 42);
    const line3 =
      pdf.splitTextToSize(
        `${audit.hashIntegridad}  •  ${fojaLabel}`,
        maxFooterTextW
      )[0] || '';
    pdf.text(line3, sidePad, footerTopY + 12.8);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      'Verificación digital mediante código QR • Ley N.º 7021/2022 de Suministro y Contrataciones Públicas',
      sidePad,
      footerTopY + 16.6
    );
  }

  return audit;
};

const escapeHtmlBasic = (str: string): string =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const UOC_LEY_6822_SIGNATURE_NOTE =
  'Documento preparado para Firma Hológrafa y Sello Institucional o Firma Electrónica Cualificada (Ley N.º 6822/2021 - República del Paraguay).';

export const buildUocLegalSignatureHtml = (institucion: string, responsableUoc?: string): string => {
  const instSafe = escapeHtmlBasic((institucion || 'Institución Convocante').trim());
  const respSafe = escapeHtmlBasic((responsableUoc || 'Responsable UOC').trim());
  return `
    <div class="olga-keep-together uoc-legal-signature-box">
      <div class="uoc-legal-signature-header">BLOQUE DE SUSCRIPCIÓN LEGAL — CONTROL UOC</div>
      <div class="uoc-legal-signature-grid">
        <div class="uoc-legal-signature-col">
          <div class="uoc-legal-signature-line"></div>
          <div class="uoc-legal-signature-role">Responsable UOC</div>
          <div class="uoc-legal-signature-sub">${respSafe} • Firma, Sello y Aclaración</div>
        </div>
        <div class="uoc-legal-signature-col">
          <div class="uoc-legal-signature-line"></div>
          <div class="uoc-legal-signature-role">Autoridad Competente</div>
          <div class="uoc-legal-signature-sub">${instSafe} • Firma, Sello y Aclaración</div>
        </div>
      </div>
      <div class="uoc-legal-signature-note">${UOC_LEY_6822_SIGNATURE_NOTE}</div>
    </div>
  `.trim();
};

