import React, { useState, useEffect } from 'react';
import { Student, TimelineEvent } from '../types';
import { Send, MessageSquare, AlertTriangle, Calendar, Award, X, Phone, UserCheck, ExternalLink } from 'lucide-react';
import { appAlert } from '../utils/appDialogs';

interface WhatsAppNotificationModalProps {
  student: Student;
  event?: TimelineEvent;
  isOpen: boolean;
  onClose: () => void;
  teacherName?: string;
  schoolName?: string;
}

type TemplateType = 'ocorrencia' | 'reuniao' | 'elogio';

export default function WhatsAppNotificationModal({
  student,
  event,
  isOpen,
  onClose,
  teacherName = 'Professor(a)',
  schoolName = 'E.E. Professor Alcides dos Santos'
}: WhatsAppNotificationModalProps) {
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateType>(
    event?.eventType === 'ocorrencia' ? 'ocorrencia' : 'reuniao'
  );
  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [customText, setCustomText] = useState<string>('');
  const [meetingDate, setMeetingDate] = useState<string>('');
  const [meetingTime, setMeetingTime] = useState<string>('09:00');

  // Initialize selected phone from student responsibles
  useEffect(() => {
    if (student.responsibles && student.responsibles.length > 0) {
      setSelectedPhone(student.responsibles[0].phone);
    }
  }, [student]);

  // Generate message based on template
  useEffect(() => {
    const responsibleName = student.responsibles?.[0]?.name || 'Senhores Pais/Responsáveis';
    const studentFirstName = student.name.split(' ')[0];

    if (selectedTemplate === 'ocorrencia') {
      const occurrenceDate = event?.date || new Date().toISOString().split('T')[0];
      const occurrenceDetail = event?.pedagogicalJustification || event?.text || 'registro disciplinar/pedagógico';
      
      const msg = `*COMUNICADO ESCOLAR - ${schoolName.toUpperCase()}*\n\n` +
        `Olá, prezado(a) ${responsibleName}!\n\n` +
        `Entramos em contato referente ao(à) estudante *${student.name}* (Turma: ${student.turma}).\n\n` +
        `📌 *Assunto:* Registro de Ocorrência Escolar\n` +
        `📅 *Data:* ${occurrenceDate}\n` +
        `📝 *Relato:* ${occurrenceDetail}\n\n` +
        `Solicitamos uma conversa em família para orientar ${studentFirstName} sobre a importância do compromisso com as atividades e normas escolares. Estamos à disposição na escola para apoiá-los.\n\n` +
        `Atenciosamente,\n` +
        `*${teacherName}*\n` +
        `${schoolName}`;
      setCustomText(msg);
    } else if (selectedTemplate === 'reuniao') {
      const formattedDate = meetingDate || 'a combinar';
      const msg = `*CONVOCAÇÃO DE REUNIÃO PEDAGÓGICA - ${schoolName.toUpperCase()}*\n\n` +
        `Prezado(a) ${responsibleName},\n\n` +
        `Convidamos vossa senhoria para uma reunião de acompanhamento pedagógico do(a) estudante *${student.name}* (Turma: ${student.turma}).\n\n` +
        `📅 *Data:* ${formattedDate}\n` +
        `⏰ *Horário:* ${meetingTime}\n` +
        `📍 *Local:* Sala dos Professores / Coordenação - ${schoolName}\n\n` +
        `Sua presença é fundamental para alinharmos estratégias que potencializem o aprendizado e desenvolvimento do estudante.\n\n` +
        `Favor confirmar o recebimento desta mensagem.\n\n` +
        `Atenciosamente,\n` +
        `*${teacherName}*\n` +
        `${schoolName}`;
      setCustomText(msg);
    } else if (selectedTemplate === 'elogio') {
      const platformInfo = student.platformStatus === 'sim' 
        ? 'Excelente engajamento e cumprimento das atividades nas plataformas digitais (SED/CMSP).' 
        : 'Destacada evolução no comportamento e participação em sala de aula.';

      const msg = `*RECONHECIMENTO ESCOLAR - ${schoolName.toUpperCase()}*\n\n` +
        `Parabéns, ${responsibleName}!\n\n` +
        `É com grande satisfação que a equipe pedagógica entra em contato para elogiar a dedicação e desempenho do(a) estudante *${student.name}* (Turma: ${student.turma}).\n\n` +
        `🌟 *Destaque:* ${platformInfo}\n` +
        `📈 *Frequência atual:* ${student.attendanceRate}%\n\n` +
        `Reconhecemos o empenho do estudante e a dedicação da família no apoio aos estudos. Continuem com esse excelente trabalho!\n\n` +
        `Com os melhores cumprimentos,\n` +
        `*${teacherName}*\n` +
        `${schoolName}`;
      setCustomText(msg);
    }
  }, [selectedTemplate, student, event, teacherName, schoolName, meetingDate, meetingTime]);

  if (!isOpen) return null;

  // Format phone to international WhatsApp standard
  const cleanNumber = (phoneStr: string) => {
    let digits = phoneStr.replace(/\D/g, '');
    if (digits.startsWith('0')) digits = digits.substring(1);
    // If doesn't start with country code 55, add it
    if (digits.length >= 10 && !digits.startsWith('55')) {
      digits = '55' + digits;
    }
    return digits;
  };

  const handleSendWhatsApp = () => {
    const rawNumber = selectedPhone || student.responsibles?.[0]?.phone || '';
    const phone = cleanNumber(rawNumber);

    if (!phone || phone.length < 10) {
      void appAlert('Telefone do responsável não cadastrado ou inválido.', { title: 'Telefone Ausente', tone: 'warning' });
      return;
    }

    const whatsappUrl = `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(customText)}`;
    
    // Log dispatch to audit
    try {
      const audit = {
        id: 'wa_' + Date.now(),
        timestamp: new Date().toISOString(),
        action: 'whatsapp_notification_sent',
        studentId: student.id,
        studentName: student.name,
        template: selectedTemplate,
        phoneTarget: phone
      };
      const existing = JSON.parse(localStorage.getItem('edugestor_whatsapp_logs') || '[]');
      existing.unshift(audit);
      localStorage.setItem('edugestor_whatsapp_logs', JSON.stringify(existing.slice(0, 100)));
    } catch {
      // non-blocking
    }

    // Open WhatsApp in new tab
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Notificação Oficial via WhatsApp
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aluno: <strong className="text-slate-700 dark:text-slate-200">{student.name}</strong> • Turma {student.turma}
            </p>
          </div>
        </div>

        {/* Template Selector Tabs */}
        <div className="grid grid-cols-3 gap-2 mb-4">
          <button
            type="button"
            onClick={() => setSelectedTemplate('ocorrencia')}
            className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
              selectedTemplate === 'ocorrencia'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 text-amber-900 dark:text-amber-200 ring-2 ring-amber-500/20'
                : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-300'
            }`}
          >
            <AlertTriangle className={`w-4 h-4 mb-1 ${selectedTemplate === 'ocorrencia' ? 'text-amber-600' : 'text-slate-400'}`} />
            <span className="text-[11px] font-bold">Ocorrência</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedTemplate('reuniao')}
            className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
              selectedTemplate === 'reuniao'
                ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-500 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20'
                : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-300'
            }`}
          >
            <Calendar className={`w-4 h-4 mb-1 ${selectedTemplate === 'reuniao' ? 'text-blue-600' : 'text-slate-400'}`} />
            <span className="text-[11px] font-bold">Reunião</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedTemplate('elogio')}
            className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
              selectedTemplate === 'elogio'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200 ring-2 ring-emerald-500/20'
                : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-300'
            }`}
          >
            <Award className={`w-4 h-4 mb-1 ${selectedTemplate === 'elogio' ? 'text-emerald-600' : 'text-slate-400'}`} />
            <span className="text-[11px] font-bold">Elogio</span>
          </button>
        </div>

        {/* Meeting date/time inputs if template is 'reuniao' */}
        {selectedTemplate === 'reuniao' && (
          <div className="grid grid-cols-2 gap-3 mb-3 p-3 bg-blue-50/50 dark:bg-blue-950/20 rounded-xl border border-blue-200/60 dark:border-blue-900/40">
            <div>
              <label className="block text-[11px] font-semibold text-blue-900 dark:text-blue-200 mb-1">
                Data Sugerida
              </label>
              <input
                type="date"
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
                className="w-full text-xs p-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-blue-900 dark:text-blue-200 mb-1">
                Horário
              </label>
              <input
                type="time"
                value={meetingTime}
                onChange={(e) => setMeetingTime(e.target.value)}
                className="w-full text-xs p-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              />
            </div>
          </div>
        )}

        {/* Responsible Selector */}
        <div className="mb-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-emerald-600" />
              Destinatário (Responsável)
            </span>
          </label>
          <div className="flex flex-col gap-1.5">
            {student.responsibles && student.responsibles.length > 0 ? (
              student.responsibles.map((r, i) => (
                <label
                  key={i}
                  className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                    selectedPhone === r.phone
                      ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-100'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="responsible_phone"
                      checked={selectedPhone === r.phone}
                      onChange={() => setSelectedPhone(r.phone)}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <div>
                      <span className="font-semibold">{r.name}</span>
                      <span className="text-[10px] text-slate-500 ml-1.5">({r.relationship})</span>
                    </div>
                  </div>
                  <span className="font-mono text-xs text-slate-600 dark:text-slate-400">{r.phone}</span>
                </label>
              ))
            ) : (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl text-xs text-amber-800 dark:text-amber-300">
                Nenhum telefone de responsável cadastrado na ficha do aluno.
              </div>
            )}
          </div>
        </div>

        {/* Message preview and editor */}
        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
            <span>Mensagem Pré-formatada (Editável)</span>
            <span className="text-[10px] text-slate-400">Pode personalizar antes do envio</span>
          </label>
          <textarea
            rows={6}
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            className="w-full text-xs font-mono bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 leading-relaxed resize-none"
          />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            Fechar
          </button>
          <button
            type="button"
            onClick={handleSendWhatsApp}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs transition-all cursor-pointer hover:scale-[1.02]"
          >
            <Send className="w-4 h-4" />
            <span>Abrir WhatsApp com Mensagem</span>
            <ExternalLink className="w-3.5 h-3.5 opacity-70" />
          </button>
        </div>
      </div>
    </div>
  );
}
