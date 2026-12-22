export interface ParsedEmailContact {
  id: string;
  nombre: string;
  primerNombre: string;
  email: string;
  telefono: string;
  plan: string;
  estado: string;
}

export interface ParsedEmailCsvResult {
  contacts: ParsedEmailContact[];
  totalRows: number;
  duplicatesRemoved: number;
  invalidCount: number;
}

export interface ParsedWhatsAppContact {
  id: string;
  nombre: string;
  primerNombre: string;
  telefono: string; // Normalizado: ej. 595981123456
  telefonoOriginal: string;
  localidad: string;
  circunscripcion: string;
  email?: string;
  plan?: string;
  estado?: string;
}

export interface ParsedWhatsAppCsvResult {
  contacts: ParsedWhatsAppContact[];
  totalRows: number;
  duplicatesRemoved: number;
  invalidCount: number;
  circunscripciones: string[];
}

export interface ExportCsvContactRow {
  nombre: string;
  email: string;
  telefono: string;
  plan: string;
  estado: string;
}

const HONORIFIC_PREFIXES = new Set([
  'esc',
  'esc.',
  'escribano',
  'escribana',
  'not',
  'not.',
  'notario',
  'notaria',
  'abg',
  'abg.',
  'abogado',
  'abogada',
  'dr',
  'dr.',
  'dra',
  'dra.',
  'lic',
  'lic.',
  'sr',
  'sr.',
  'sra',
  'sra.',
  'ing',
  'ing.',
  'np',
  'n.p.',
]);

const normalizeHeaderKey = (raw: string): string =>
  raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const detectCsvDelimiter = (text: string): ',' | ';' | '\t' => {
  const firstLines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 5);

  if (firstLines.length === 0) return ',';

  const countOutsideQuotes = (line: string, sep: string): number => {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes && ch === sep) {
        count++;
      }
    }
    return count;
  };

  const scores = {
    ',': firstLines.reduce((acc, l) => acc + countOutsideQuotes(l, ','), 0),
    ';': firstLines.reduce((acc, l) => acc + countOutsideQuotes(l, ';'), 0),
    '\t': firstLines.reduce((acc, l) => acc + countOutsideQuotes(l, '\t'), 0),
  };

  if (scores[';'] > scores[','] && scores[';'] >= scores['\t']) return ';';
  if (scores['\t'] > scores[','] && scores['\t'] > scores[';']) return '\t';
  return ',';
};

export const parseCsvMatrix = (rawText: string): string[][] => {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(cleanText);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }

  return rows;
};

const BUSINESS_NAME_PREFIX_REGEX = /^(inmobiliaria|escriban[ií]a|estudio|notar[ií]a|playa)\b/i;

export const isBusinessOrOfficeName = (fullName: string): boolean => {
  const clean = (fullName || '').trim();
  if (!clean) return false;
  return BUSINESS_NAME_PREFIX_REGEX.test(clean);
};

export const extractPrimerNombre = (fullName: string, explicitFirstName?: string): string => {
  const clean = (fullName || '').trim();
  const explicit = (explicitFirstName || '').trim();

  if (isBusinessOrOfficeName(clean) && (!explicit || isBusinessOrOfficeName(explicit))) {
    return `equipo de ${clean}`;
  }

  if (explicit) {
    if (isBusinessOrOfficeName(explicit)) {
      return `equipo de ${clean || explicit}`;
    }
    return explicit.split(/\s+/)[0] || explicit;
  }

  if (!clean) return '';

  // Formato "APELLIDO, NOMBRE"
  if (clean.includes(',')) {
    const afterComma = clean.split(',').slice(1).join(' ').trim();
    if (afterComma) {
      const tokens = afterComma.split(/\s+/).filter(Boolean);
      const firstReal = tokens.find((tok) => !HONORIFIC_PREFIXES.has(tok.toLowerCase()));
      if (firstReal) return formatNameCase(firstReal);
    }
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  const firstReal = tokens.find((tok) => !HONORIFIC_PREFIXES.has(tok.toLowerCase())) || tokens[0] || '';
  return formatNameCase(firstReal);
};

const formatNameCase = (token: string): string => {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed === trimmed.toUpperCase() && trimmed.length > 1) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
  }
  return trimmed;
};

export const isValidEmail = (email: string): boolean => {
  const clean = (email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
};

export const normalizeParaguayPhone = (raw: string): string => {
  if (!raw) return '';
  // Si trae varios números separados por / ; , | tomamos el primero válido
  const candidates = raw.split(/[\/;,|]+/).map((s) => s.trim()).filter(Boolean);
  for (const cand of candidates) {
    let digits = cand.replace(/\D/g, '');
    if (!digits) continue;
    if (digits.startsWith('00')) {
      digits = digits.slice(2);
    }
    if (digits.startsWith('5950')) {
      digits = '595' + digits.slice(4);
    }
    if (digits.startsWith('09') && digits.length >= 10) {
      digits = '595' + digits.slice(1);
    } else if (digits.startsWith('9') && digits.length === 9) {
      digits = '595' + digits;
    } else if (!digits.startsWith('595') && digits.length === 9) {
      digits = '595' + digits;
    }
    // Celular paraguayo válido: 5959XXXXXXXX (12 dígitos) o internacional >= 10 dígitos
    if (digits.length >= 10 && digits.length <= 15) {
      return digits;
    }
  }
  return '';
};

const findHeaderIndex = (headers: string[], candidates: string[]): number => {
  for (const exact of candidates) {
    const idx = headers.indexOf(exact);
    if (idx !== -1) return idx;
  }
  for (const partial of candidates) {
    const idx = headers.findIndex((h) => h.includes(partial));
    if (idx !== -1) return idx;
  }
  return -1;
};

export const parseEmailsFromCsv = (csvText: string): ParsedEmailCsvResult => {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return { contacts: [], totalRows: 0, duplicatesRemoved: 0, invalidCount: 0 };
  }

  const normalizedHeaders = matrix[0].map(normalizeHeaderKey);
  const emailIdx = findHeaderIndex(normalizedHeaders, [
    'email',
    'correo',
    'correo_electronico',
    'e_mail',
    'mail',
  ]);
  const nombreIdx = findHeaderIndex(normalizedHeaders, [
    'nombre',
    'nombre_completo',
    'razon_social',
    'escribano',
    'cliente',
    'titular',
  ]);
  const primerNombreIdx = findHeaderIndex(normalizedHeaders, [
    'primer_nombre',
    'first_name',
    'nombre_pila',
  ]);
  const telefonoIdx = findHeaderIndex(normalizedHeaders, [
    'whatsapp_principal',
    'whatsapp',
    'telefono',
    'celular',
    'movil',
  ]);
  const planIdx = findHeaderIndex(normalizedHeaders, ['plan', 'paquete', 'suscripcion']);
  const estadoIdx = findHeaderIndex(normalizedHeaders, ['estado', 'status']);

  // Si la primera fila ya contiene un email, tratar como CSV sin encabezados
  const firstRowHasEmail = emailIdx === -1 && matrix[0].some((cell) => isValidEmail(cell));
  const dataRows = firstRowHasEmail ? matrix : matrix.slice(1);

  const seen = new Set<string>();
  const contacts: ParsedEmailContact[] = [];
  let duplicatesRemoved = 0;
  let invalidCount = 0;

  dataRows.forEach((row, index) => {
    let rawEmail = emailIdx >= 0 ? row[emailIdx] || '' : '';
    if (!rawEmail) {
      rawEmail = row.find((cell) => isValidEmail(cell)) || '';
    }
    const cleanEmail = rawEmail.trim();
    if (!isValidEmail(cleanEmail)) {
      invalidCount++;
      return;
    }
    const key = cleanEmail.toLowerCase();
    if (seen.has(key)) {
      duplicatesRemoved++;
      return;
    }
    seen.add(key);

    const rawNombre =
      (nombreIdx >= 0 ? row[nombreIdx] : '') ||
      (primerNombreIdx >= 0 ? row[primerNombreIdx] : '') ||
      cleanEmail.split('@')[0];
    const primerNombre = extractPrimerNombre(
      rawNombre,
      primerNombreIdx >= 0 ? row[primerNombreIdx] : undefined
    );

    contacts.push({
      id: `csv-mail-${index}-${key}`,
      nombre: rawNombre.trim(),
      primerNombre: primerNombre || rawNombre.trim(),
      email: cleanEmail,
      telefono: telefonoIdx >= 0 ? (row[telefonoIdx] || '').trim() : '',
      plan: planIdx >= 0 ? (row[planIdx] || '').trim() || 'Externo CSV' : 'Externo CSV',
      estado: estadoIdx >= 0 ? (row[estadoIdx] || '').trim() || 'Externo' : 'Externo',
    });
  });

  return {
    contacts,
    totalRows: dataRows.length,
    duplicatesRemoved,
    invalidCount,
  };
};

export const parseWhatsAppFromCsv = (csvText: string): ParsedWhatsAppCsvResult => {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return {
      contacts: [],
      totalRows: 0,
      duplicatesRemoved: 0,
      invalidCount: 0,
      circunscripciones: [],
    };
  }

  const normalizedHeaders = matrix[0].map(normalizeHeaderKey);
  const phoneIdx = findHeaderIndex(normalizedHeaders, [
    'whatsapp_principal',
    'whatsapp',
    'telefono',
    'celular',
    'movil',
    'nro_whatsapp',
    'numero',
    'tel',
  ]);
  const nombreIdx = findHeaderIndex(normalizedHeaders, [
    'nombre',
    'nombre_completo',
    'escribano',
    'escribana',
    'razon_social',
    'titular',
    'cliente',
  ]);
  const primerNombreIdx = findHeaderIndex(normalizedHeaders, [
    'primer_nombre',
    'first_name',
    'nombre_pila',
  ]);
  const localidadIdx = findHeaderIndex(normalizedHeaders, [
    'localidad',
    'ciudad',
    'distrito',
    'municipio',
  ]);
  const circunscripcionIdx = findHeaderIndex(normalizedHeaders, [
    'circunscripcion',
    'departamento',
    'zona',
    'region',
  ]);
  const emailIdx = findHeaderIndex(normalizedHeaders, ['email', 'correo', 'e_mail']);

  const firstRowHasPhone = phoneIdx === -1 && matrix[0].some((cell) => Boolean(normalizeParaguayPhone(cell)));
  const dataRows = firstRowHasPhone ? matrix : matrix.slice(1);

  const seen = new Set<string>();
  const contacts: ParsedWhatsAppContact[] = [];
  const circSet = new Set<string>();
  let duplicatesRemoved = 0;
  let invalidCount = 0;

  dataRows.forEach((row, index) => {
    let rawPhone = phoneIdx >= 0 ? row[phoneIdx] || '' : '';
    if (!rawPhone) {
      rawPhone = row.find((cell) => Boolean(normalizeParaguayPhone(cell))) || '';
    }
    const normalizedPhone = normalizeParaguayPhone(rawPhone);
    if (!normalizedPhone) {
      invalidCount++;
      return;
    }
    if (seen.has(normalizedPhone)) {
      duplicatesRemoved++;
      return;
    }
    seen.add(normalizedPhone);

    const rawNombre =
      (nombreIdx >= 0 ? row[nombreIdx] : '') ||
      (primerNombreIdx >= 0 ? row[primerNombreIdx] : '') ||
      'Contacto';
    const primerNombre = extractPrimerNombre(
      rawNombre,
      primerNombreIdx >= 0 ? row[primerNombreIdx] : undefined
    );
    const localidad = localidadIdx >= 0 ? (row[localidadIdx] || '').trim() : '';
    const circunscripcion = circunscripcionIdx >= 0 ? (row[circunscripcionIdx] || '').trim() : '';

    if (circunscripcion) {
      circSet.add(circunscripcion);
    }

    contacts.push({
      id: `csv-wa-${index}-${normalizedPhone}`,
      nombre: rawNombre.trim(),
      primerNombre: primerNombre || rawNombre.trim(),
      telefono: normalizedPhone,
      telefonoOriginal: rawPhone.trim() || `+${normalizedPhone}`,
      localidad,
      circunscripcion,
      email: emailIdx >= 0 ? (row[emailIdx] || '').trim() : '',
      plan: 'Externo CSV',
      estado: 'Externo',
    });
  });

  const circunscripciones = Array.from(circSet).sort((a, b) => a.localeCompare(b, 'es'));

  return {
    contacts,
    totalRows: dataRows.length,
    duplicatesRemoved,
    invalidCount,
    circunscripciones,
  };
};

export const interpolateWhatsAppMessage = (
  template: string,
  contact?: { primerNombre?: string; nombre?: string; localidad?: string } | null
): string => {
  if (!template) return '';
  const nombre = (contact?.nombre || '').trim() || 'Colega';
  const esEmpresaOEscribania = isBusinessOrOfficeName(nombre);
  const rawPrimerNombre = (contact?.primerNombre || '').trim();
  const primerNombre =
    esEmpresaOEscribania && (!rawPrimerNombre || isBusinessOrOfficeName(rawPrimerNombre))
      ? `equipo de ${nombre}`
      : rawPrimerNombre || extractPrimerNombre(nombre) || 'Colega';
  const localidad = (contact?.localidad || '').trim() || 'Paraguay';

  let result = template;
  if (esEmpresaOEscribania && primerNombre.toLowerCase().startsWith('equipo de ')) {
    result = result.replace(/\bEsc\.\s*\{\s*primer_nombre\s*\}/gi, primerNombre);
  }

  return result
    .replace(/\{\s*primer_nombre\s*\}/gi, primerNombre)
    .replace(/\{\s*nombre\s*\}/gi, nombre)
    .replace(/\{\s*localidad\s*\}/gi, localidad)
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
};

const escapeCsvCell = (value: unknown): string => {
  const str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (/[",;\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const exportContactsToCsv = (rows: ExportCsvContactRow[], filename: string): void => {
  const header = ['nombre', 'email', 'telefono', 'plan', 'estado'];
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [
        escapeCsvCell(r.nombre),
        escapeCsvCell(r.email),
        escapeCsvCell(r.telefono),
        escapeCsvCell(r.plan),
        escapeCsvCell(r.estado),
      ].join(',')
    ),
  ];

  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};
