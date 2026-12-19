import React, { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  UserCheck,
  FileCheck2,
  ChevronDown,
  ArrowRight,
  Database,
  Check,
  Layers,
  KeyRound,
  Printer
} from 'lucide-react';

export interface GobernanzaFaqItem {
  id: string;
  question: string;
  answer: string;
}

export const GOBERNANZA_FAQS: GobernanzaFaqItem[] = [
  {
    id: 'datos-ia',
    question: '¿Qué datos procesa la IA y cuáles quedan solo en mi base de datos?',
    answer:
      'La IA procesa exclusivamente el fragmento documental que el operador envía en ese momento (por ejemplo, una cédula, un contrato, un pagaré o un borrador societario) para extraer campos estructurados o proponer redacción. La información completa de tu empresa o estudio —clientes, comprobantes, expedientes, recibos, llaves y certificados digitales .p12— permanece exclusivamente en tu entorno aislado de Firebase y Google Cloud, y nunca se utiliza para entrenar modelos públicos.'
  },
  {
    id: 'certificados-p12',
    question: '¿Cómo se protegen los certificados .p12 para facturación electrónica SIFEN?',
    answer:
      'Cada certificado PKCS#12 (.p12 / .pfx) y su contraseña de apertura se resguardan de forma aislada por contribuyente en Google Cloud Storage y backend SIFEN dedicado, separados del navegador y de otros clientes. Ningún vendedor externo ni otra empresa o estudio puede visualizar certificados, claves privadas ni transmitir facturas electrónicas en nombre de tu contribuyente.'
  },
  {
    id: 'confirmacion-manual',
    question: '¿Qué acciones requieren confirmación manual obligatoria?',
    answer:
      'Todas las acciones con impacto comercial, jurídico o fiscal exigen validación explícita del titular o usuario autorizado de tu empresa o estudio: transmitir comprobantes electrónicos a SIFEN v150 (DNIT), emitir pagarés a la orden definitivos, cerrar contratos, escritos o actas de Constitución de S.A., y ejecutar la impresión física en papel oficial.'
  },
  {
    id: 'calibracion-papel-oficial',
    question: '¿Cómo funciona la exportación limpia A4 y la calibración en papel oficial?',
    answer:
      'Para empresas, estudios contables, inmobiliarias, playas de vehículos y abogados, O.L.G.A. genera documentos, contratos, recibos y pagarés listos para imprimir o exportar en formato A4 y PDF limpio. Además, para escribanías incluye el Lienzo Notarial con coordenadas milimétricas independientes por plantilla (Protocolo, Certificación de Firmas, Concuerda y Legalización) ajustadas a hojas oficiales CSJ de 216 × 330 mm.'
  }
];

const CONTROL_MATRIX = [
  {
    proceso: 'Facturación Electrónica SIFEN v150',
    iaAsiste: 'Prepara ítems, valida RUC/DV ante DNIT y estructura el comprobante electrónico.',
    controlTitular: 'Confirmación explícita antes de firmar con .p12 y transmitir a la DNIT.'
  },
  {
    proceso: 'Pagaré Fácil (3 pasos)',
    iaAsiste: 'Extrae montos, cuotas, vencimientos y datos del deudor desde texto o borrador.',
    controlTitular: 'Verificación de C.I./RUC, importe en letras y emisión definitiva manual.'
  },
  {
    proceso: 'Contratos, Escritos y Constitución de S.A.',
    iaAsiste: 'Autocompleta partes o socios, organiza cláusulas y propone borradores editables.',
    controlTitular: 'Revisión profesional y aprobación expresa antes de cerrar o compartir.'
  },
  {
    proceso: 'Exportación A4 y Papel Oficial CSJ',
    iaAsiste: 'Maqueta documentos A4 limpios y plantillas milimétricas (216 × 330 mm).',
    controlTitular: 'Vista previa obligatoria y orden de impresión ejecutada solo por el operador.'
  }
];

interface GobernanzaSectionProps {
  onStartTrial?: () => void;
}

export const GobernanzaSection: React.FC<GobernanzaSectionProps> = ({ onStartTrial }) => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const handleToggle = (index: number) => {
    setOpenIndex((prev) => (prev === index ? null : index));
  };

  return (
    <section
      id="gobernanza-ia"
      aria-labelledby="gobernanza-ia-heading"
      className="py-20 lg:py-24 bg-slate-950 text-slate-100 border-y border-slate-800 scroll-mt-20"
    >
      <div className="max-w-7xl mx-auto px-6 space-y-14">
        {/* Cabecera + Brecha de Gobernanza */}
        <div className="grid lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest uppercase text-blue-400">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>GOBERNANZA Y CONTROL OPERATIVO</span>
            </div>

            <h2
              id="gobernanza-ia-heading"
              className="text-3xl sm:text-4xl lg:text-[40px] font-black text-white leading-[1.15] tracking-tight text-balance"
            >
              El 92% ya usa IA, pero solo el 41% la gobierna. Tu empresa o estudio no es un experimento.
            </h2>

            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              O.L.G.A. combina automatización inteligente con control estricto: los datos de tu empresa o estudio operan en un entorno aislado y ninguna acción comercial, legal o fiscal se ejecuta sin confirmación humana.
            </p>
          </div>

          {/* Micro-componente UI: Brecha de Gobernanza + Flujo de Control */}
          <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <span className="text-xs font-semibold text-slate-300">
                Brecha real de gobernanza de IA empresarial
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                Estándar O.L.G.A.
              </span>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-medium">Equipos que ya utilizan IA en su operativa</span>
                  <span className="font-mono tabular-nums font-bold text-white">92%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full w-[92%] rounded-full bg-slate-400" />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-medium">Organizaciones con gobernanza y control formal</span>
                  <span className="font-mono tabular-nums font-bold text-amber-400">41%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full w-[41%] rounded-full bg-amber-400" />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-white font-semibold">Acciones fiscales y documentales con validación humana en O.L.G.A.</span>
                  <span className="font-mono tabular-nums font-bold text-emerald-400">100%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full w-full rounded-full bg-emerald-500" />
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
              <span>Entorno aislado por empresa o estudio</span>
              <span aria-hidden="true">·</span>
              <span>Cero entrenamiento con tus archivos</span>
              <span aria-hidden="true">·</span>
              <span>Control total del titular</span>
            </div>
          </div>
        </div>

        {/* 3 Tarjetas de Arquitectura */}
        <div className="grid md:grid-cols-3 gap-6 items-stretch">
          <article className="bg-slate-900/75 border border-slate-800 rounded-2xl p-7 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center">
                  <Database className="w-5 h-5" />
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">01</span>
              </div>

              <h3 className="text-lg font-bold text-white leading-snug">
                Aislamiento Multi-Tenant (Firebase + Google Cloud)
              </h3>

              <p className="text-sm text-slate-300 leading-relaxed">
                Cada empresa, estudio profesional o escribanía opera en su propio entorno lógico aislado. Facturas, contratos, pagarés y certificados digitales <code className="font-mono text-xs text-blue-300">.p12</code> nunca se mezclan entre clientes ni se utilizan para entrenar modelos públicos.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center gap-2 text-xs text-slate-400">
              <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Workspace privado · Certificados .p12 segregados</span>
            </div>
          </article>

          <article className="bg-slate-900/75 border border-slate-800 rounded-2xl p-7 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                  <UserCheck className="w-5 h-5" />
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">02</span>
              </div>

              <h3 className="text-lg font-bold text-white leading-snug">
                Confirmación Humana Obligatoria (Human-in-the-Loop)
              </h3>

              <p className="text-sm text-slate-300 leading-relaxed">
                La IA acelera la extracción de pagarés, la redacción de contratos y escritos, el autocompletado de socios y la organización documental, pero <strong className="text-white font-semibold">jamás</strong> transmite a SIFEN, emite un comprobante ni imprime en papel oficial sin validación explícita del titular.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center gap-2 text-xs text-slate-400">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Borradores auditables · Emisión solo bajo orden humana</span>
            </div>
          </article>

          <article className="bg-slate-900/75 border border-slate-800 rounded-2xl p-7 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
                  <FileCheck2 className="w-5 h-5" />
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">03</span>
              </div>

              <h3 className="text-lg font-bold text-white leading-snug">
                Trazabilidad y Cumplimiento Local (DNIT / SIFEN)
              </h3>

              <p className="text-sm text-slate-300 leading-relaxed">
                Consultas de RUC bajo demanda, validación silenciosa de registros sin frenar la operativa y bitácora clara de estados, cobranzas y fechas dentro del panel de tu empresa o estudio.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center gap-2 text-xs text-slate-400">
              <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>SIFEN v150 · RUC / DV · Historial auditable</span>
            </div>
          </article>
        </div>

        {/* Matriz de Control Human-in-the-Loop + Acordeón de Transparencia */}
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          {/* Tabla de Límites de Automatización */}
          <div className="lg:col-span-5 bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Límites claros entre IA y decisión humana
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Control auditable diseñado para empresas, estudios y escribanías.
                </p>
              </div>
              <KeyRound className="w-4 h-4 text-blue-400 shrink-0" />
            </div>

            <div className="divide-y divide-slate-800/80">
              {CONTROL_MATRIX.map((row) => (
                <div key={row.proceso} className="p-4 sm:px-6 space-y-2 text-xs">
                  <div className="font-semibold text-white flex items-center justify-between gap-2">
                    <span>{row.proceso}</span>
                    <span className="text-[11px] font-mono text-emerald-400">Validación obligatoria</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] leading-relaxed">
                    <div className="text-slate-400">
                      <span className="text-slate-300 font-semibold block">Asistencia IA:</span>
                      {row.iaAsiste}
                    </div>
                    <div className="text-slate-300">
                      <span className="text-blue-300 font-semibold block">Control humano:</span>
                      {row.controlTitular}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Acordeón interactivo de Transparencia */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <h3 className="text-xl font-bold text-white">
                  Transparencia técnica para Empresas, Estudios y Escribanías
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  Respuestas directas sobre privacidad de datos, certificados SIFEN v150 y control operativo.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
                <Printer className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-mono tabular-nums">A4 · CSJ 216×330 mm</span>
              </div>
            </div>

            <div className="space-y-3">
              {GOBERNANZA_FAQS.map((item, idx) => {
                const isOpen = openIndex === idx;
                return (
                  <article
                    key={item.id}
                    className={`rounded-xl border transition-colors ${
                      isOpen
                        ? 'bg-slate-900 border-blue-500/40'
                        : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggle(idx)}
                      aria-expanded={isOpen}
                      aria-controls={`gobernanza-panel-${item.id}`}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xl"
                    >
                      <span className="text-sm font-semibold text-white leading-snug">
                        {item.question}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-blue-400' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div
                        id={`gobernanza-panel-${item.id}`}
                        className="px-5 pb-4 pt-1 text-sm text-slate-300 leading-relaxed border-t border-slate-800/80"
                      >
                        {item.answer}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {onStartTrial && (
              <div className="pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-slate-800/80">
                <div className="text-xs text-slate-400">
                  Sin instalación · Configuración asistida · Datos aislados
                </div>
                <button
                  type="button"
                  onClick={() => onStartTrial()}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-bold rounded-xl transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Entrar a mi Consola</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default GobernanzaSection;
