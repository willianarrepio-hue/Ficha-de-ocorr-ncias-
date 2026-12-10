import React, { useState } from 'react';
import { Teacher } from '../types';
import { Shield, User, Key, RefreshCw, Lock, Check, AlertTriangle, HardDrive } from 'lucide-react';
import { recordAuditLog } from '../firebase';
import { appAlert } from '../utils/appDialogs';
import { isSharedDeviceMode, setSharedDeviceMode } from '../utils/offlineDataVault';

interface ConfigViewProps {
  teacher: Teacher;
  setTeacher: React.Dispatch<React.SetStateAction<Teacher>>;
}

export default function ConfigView({ teacher, setTeacher }: ConfigViewProps) {
  const [accessLevel, setAccessLevel] = useState<string>('Professor');
  const [editTeacher, setEditTeacher] = useState({
    name: teacher.name,
    schoolName: teacher.school.name,
    diretoria: teacher.school.diretoriaEnsino,
    municipio: teacher.school.municipio,
    disciplines: teacher.disciplines.join(', '),
    schedules: teacher.schedules || ''
  });
  
  const [saveMsg, setSaveMsg] = useState(false);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passError, setPassError] = useState<string | null>(null);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);

  // 2FA simulation state
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(() => {
    return localStorage.getItem(`edugestor_2fa_enabled_${teacher.id}`) === 'true';
  });
  const [showTwoFactorSetup, setShowTwoFactorSetup] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);
  const [sharedDevice, setSharedDevice] = useState<boolean>(() => isSharedDeviceMode());

  const handleToggleSharedDevice = (checked: boolean) => {
    setSharedDevice(checked);
    setSharedDeviceMode(checked);
  };

  const handlePasswordChangeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    setPassSuccess(null);

    const savedPasswords = JSON.parse(localStorage.getItem('edugestor_user_passwords') || '{}');
    const userEmail = teacher.email?.toLowerCase().trim() || '';
    const currentSaved = savedPasswords[userEmail] || 'senha123';

    if (currentPassword !== currentSaved) {
      setPassError('A senha atual informada está incorreta.');
      return;
    }
    if (newPassword.length < 4) {
      setPassError('A nova senha deve possuir ao menos 4 caracteres.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPassError('A nova senha e a confirmação não coincidem.');
      return;
    }

    // Save new password
    savedPasswords[userEmail] = newPassword;
    localStorage.setItem('edugestor_user_passwords', JSON.stringify(savedPasswords));

    recordAuditLog({
      action: 'password_change',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Senha de acesso alterada pelo próprio usuário.`,
      schoolName: teacher.school.name
    });

    setPassSuccess('Sua senha de acesso foi atualizada com sucesso!');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
  };

  const handleToggle2FA = () => {
    if (twoFactorEnabled) {
      // Disable 2FA
      setTwoFactorEnabled(false);
      localStorage.setItem(`edugestor_2fa_enabled_${teacher.id}`, 'false');
      
      recordAuditLog({
        action: '2fa_disabled',
        userId: teacher.id,
        userName: teacher.name,
        userRole: teacher.role,
        details: `Autenticação de dois fatores (2FA) desativada.`,
        schoolName: teacher.school.name
      });
      void appAlert('Autenticação em duas etapas desativada com sucesso.', { title: 'Segurança 2FA', tone: 'info' });
    } else {
      setShowTwoFactorSetup(true);
    }
  };

  const handleVerify2FACode = (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFactorError(null);
    if (twoFactorCode !== '123456') {
      setTwoFactorError('Código verificador incorreto. Digite 123456 para simular.');
      return;
    }

    setTwoFactorEnabled(true);
    localStorage.setItem(`edugestor_2fa_enabled_${teacher.id}`, 'true');
    setShowTwoFactorSetup(false);
    setTwoFactorCode('');

    recordAuditLog({
      action: '2fa_enabled',
      userId: teacher.id,
      userName: teacher.name,
      userRole: teacher.role,
      details: `Autenticação de dois fatores (2FA) ativada com sucesso.`,
      schoolName: teacher.school.name
    });
    void appAlert('Autenticação em Duas Etapas (2FA) ativada com sucesso no EduGestor!', { title: '2FA Ativado', tone: 'success' });
  };

  const handleSaveConfigs = (e: React.FormEvent) => {
    e.preventDefault();
    const isAdmin =
      ['diretor', 'vice-diretor', 'coordenador', 'admin-geral', 'super-admin'].includes(teacher.role) ||
      teacher.email?.toLowerCase().trim() === 'willian.arrepio@gmail.com';
    const updated: Teacher = {
      ...teacher,
      name: editTeacher.name,
      school: isAdmin
        ? {
            name: editTeacher.schoolName,
            diretoriaEnsino: editTeacher.diretoria,
            municipio: editTeacher.municipio
          }
        : teacher.school,
      disciplines: editTeacher.disciplines.split(',').map(d => d.trim()).filter(Boolean),
      schedules: editTeacher.schedules
    };

    setTeacher(updated);
    localStorage.setItem('edugestor_teacher', JSON.stringify(updated));
    setSaveMsg(true);
    setTimeout(() => setSaveMsg(false), 2000);
  };

  return (
    <div className="space-y-6" id="config-view">
      {/* Title */}
      <div>
        <h2 className="text-xl font-bold text-slate-800 dark:text-white">Configurações do Professor & Escola</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Personalize seus dados cadastrais, acesse chaves de segurança e mude os níveis de visualização do sistema.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Esquerda: Nível de Acesso da Rede (Simulador de LGPD/Funções) */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Shield className="w-4 h-4 mr-1.5 text-blue-600" /> Nível de Acesso (LGPD)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Restrições ativas de visibilidade de dados conforme as resoluções da Seduc-SP.</p>

          <div className="space-y-2.5 pt-2">
            {[
              { role: 'Professor', desc: 'Acesso total apenas às suas turmas, diário e prontuário dos seus alunos.' },
              { role: 'Coordenador Pedagógico', desc: 'Acesso consolidado de todos os professores e acompanhamento de relatórios.' },
              { role: 'Diretor Escolar', desc: 'Visualização de dados institucionais, encaminhamentos e frequência global.' },
              { role: 'Administrador', desc: 'Configuração integral de tabelas, servidores e chaves do Gemini API.' }
            ].map(r => (
              <button
                key={r.role}
                type="button"
                onClick={() => setAccessLevel(r.role)}
                className={`w-full text-left p-3 rounded-lg border text-xs cursor-pointer transition-all ${
                  accessLevel === r.role 
                    ? 'bg-blue-50/60 border-blue-200 dark:bg-blue-950/20 dark:border-blue-900 text-blue-900 dark:text-blue-400 font-semibold' 
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                <div className="flex justify-between font-bold text-[11px] mb-0.5">
                  <span>{r.role}</span>
                  {accessLevel === r.role && <span className="text-blue-600 dark:text-blue-400 text-[10px]">Ativo</span>}
                </div>
                <p className="font-normal text-slate-500 leading-normal">{r.desc}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Direita: Cadastro do Professor */}
        <form onSubmit={handleSaveConfigs} className="lg:col-span-2 bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-6">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <User className="w-4 h-4 mr-1.5 text-blue-600" /> Perfil do Professor
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Nome do Professor</label>
              <input 
                type="text" 
                value={editTeacher.name}
                onChange={(e) => setEditTeacher({...editTeacher, name: e.target.value})}
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Escola Sede</label>
              <input 
                type="text" 
                value={editTeacher.schoolName}
                onChange={(e) => setEditTeacher({...editTeacher, schoolName: e.target.value})}
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Diretoria de Ensino</label>
              <input 
                type="text" 
                value={editTeacher.diretoria}
                onChange={(e) => setEditTeacher({...editTeacher, diretoria: e.target.value})}
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Município</label>
              <input 
                type="text" 
                value={editTeacher.municipio}
                onChange={(e) => setEditTeacher({...editTeacher, municipio: e.target.value})}
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Disciplinas (Separadas por vírgula)</label>
              <input 
                type="text" 
                value={editTeacher.disciplines}
                onChange={(e) => setEditTeacher({...editTeacher, disciplines: e.target.value})}
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
              />
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Horários e Regência</label>
              <input 
                type="text" 
                value={editTeacher.schedules}
                onChange={(e) => setEditTeacher({...editTeacher, schedules: e.target.value})}
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button 
              type="submit"
              disabled={saveMsg}
              className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-500 text-white font-semibold text-xs px-5 py-2.5 rounded-lg flex items-center space-x-1 transition-colors cursor-pointer"
            >
              {saveMsg ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Salvando Perfil...</span>
                </>
              ) : (
                <span>Salvar Perfil</span>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Security row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
        {/* Card: Alterar Senha */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Lock className="w-4 h-4 mr-1.5 text-blue-600" /> Segurança: Alterar Senha de Acesso
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Mantenha sua conta corporativa segura atualizando sua senha periodicamente.
          </p>

          {passError && (
            <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-3 rounded-lg text-xs text-rose-700 dark:text-rose-400 flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{passError}</span>
            </div>
          )}

          {passSuccess && (
            <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-3 rounded-lg text-xs text-emerald-700 dark:text-emerald-400 flex items-start space-x-2">
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{passSuccess}</span>
            </div>
          )}

          <form onSubmit={handlePasswordChangeSubmit} className="space-y-3.5 text-xs">
            <div className="space-y-1">
              <label className="font-bold text-slate-600 dark:text-slate-400">Senha de Acesso Atual</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Sua senha atual"
                className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Nova Senha</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 4 caracteres"
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>
              <div className="space-y-1">
                <label className="font-bold text-slate-600 dark:text-slate-400">Confirmar Nova Senha</label>
                <input
                  type="password"
                  required
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Redigite a nova senha"
                  className="w-full bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 rounded-lg text-xs transition-colors cursor-pointer"
            >
              Atualizar Minha Senha
            </button>
          </form>
        </div>

        {/* Card: 2FA simulation */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
            <Shield className="w-4 h-4 mr-1.5 text-blue-600" /> Duplo Fator de Autenticação (2FA)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Adicione uma camada extra de segurança à sua conta corporativa exigindo um token gerado pelo seu smartphone a cada login.
          </p>

          <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200/55 dark:border-slate-850">
            <div className="space-y-0.5">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-150">Status da Autenticação</span>
              <p className="text-[10px] text-slate-450 dark:text-slate-500">
                {twoFactorEnabled ? 'Ativo e protegendo sua sessão escolar.' : 'Inativo. Sua conta está menos protegida.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggle2FA}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-all ${
                twoFactorEnabled
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/25 dark:text-rose-450 dark:hover:bg-rose-950/45'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
              }`}
            >
              {twoFactorEnabled ? 'Desativar 2FA' : 'Ativar 2FA'}
            </button>
          </div>

          {showTwoFactorSetup && (
            <div className="border border-indigo-100 dark:border-indigo-900/60 bg-indigo-50/20 dark:bg-indigo-950/10 rounded-xl p-4 space-y-3.5 animate-fade-in text-xs">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-slate-850 dark:text-slate-150 flex items-center">
                  <Key className="w-3.5 h-3.5 mr-1 text-indigo-500" /> Configurar Autenticação
                </span>
                <button
                  type="button"
                  onClick={() => setShowTwoFactorSetup(false)}
                  className="text-slate-400 hover:text-slate-650 text-xs font-bold"
                >
                  Cancelar
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3.5 bg-white dark:bg-slate-900 p-3 rounded-lg border border-indigo-50 dark:border-indigo-950">
                {/* Simulated QR Code box */}
                <div className="w-24 h-24 shrink-0 bg-slate-200 dark:bg-slate-850 rounded-lg flex flex-col items-center justify-center border border-slate-300 dark:border-slate-700 text-center p-1 relative overflow-hidden select-none">
                  <div className="grid grid-cols-4 gap-1 opacity-80 w-16 h-16">
                    {Array.from({ length: 16 }).map((_, i) => (
                      <div key={i} className={`rounded-xs ${i % 3 === 0 || i % 5 === 1 ? 'bg-slate-900 dark:bg-white' : 'bg-transparent'}`} />
                    ))}
                  </div>
                  <span className="absolute bottom-0.5 bg-slate-900/80 text-white text-[8px] font-semibold px-1 rounded-sm tracking-widest">SGP-2FA</span>
                </div>
                <div className="space-y-1.5">
                  <p className="font-extrabold text-slate-700 dark:text-slate-350 text-[11px]">Como ativar o token:</p>
                  <ol className="list-decimal list-inside space-y-0.5 text-[10px] text-slate-500 leading-normal">
                    <li>Abra o Google Authenticator ou similar;</li>
                    <li>Leia o código QR ao lado ou use a chave manual;</li>
                    <li>Informe abaixo o código de 6 dígitos gerado.</li>
                  </ol>
                  <p className="text-[10px] text-indigo-600 dark:text-indigo-450 font-bold">Chave Manual: <span className="font-mono bg-slate-100 dark:bg-slate-950 p-0.5 rounded px-1 select-all">EDUG ESTO RIA2 FA</span></p>
                </div>
              </div>

              {twoFactorError && (
                <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-2.5 rounded-lg text-xs text-rose-700 dark:text-rose-400">
                  {twoFactorError}
                </div>
              )}

              <form onSubmit={handleVerify2FACode} className="space-y-2">
                <div className="space-y-1">
                  <label className="font-bold text-slate-650 dark:text-slate-400">Código Verificador do App (Digite 123456 para simular):</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="Digite 123456"
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 font-bold text-center tracking-widest text-xs text-slate-800 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 rounded-lg text-xs cursor-pointer"
                >
                  Verificar e Concluir Ativação
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Offline & Session Privacy (LGPD) */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-750 shadow-sm space-y-3 mt-6">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center tracking-tight">
          <HardDrive className="w-4 h-4 mr-1.5 text-blue-600" /> Sessão Persistente & Privacidade Offline (LGPD)
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          O EduGestor mantém sua sessão ativa e todos os dados pedagógicos pré-carregados neste aparelho até você clicar em Sair. Em computadores da sala dos professores ou laboratórios compartilhados, ative a limpeza automática ao sair.
        </p>
        <label className="flex items-start justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200/70 dark:border-slate-800 cursor-pointer">
          <div className="space-y-0.5">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block">
              Computador compartilhado (limpar cache e mídias offline ao clicar em Sair)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
              Quando ativo, remove prontuários locais, histórico pré-carregado, fotos e áudios do navegador ao encerrar a sessão.
            </span>
          </div>
          <input
            type="checkbox"
            checked={sharedDevice}
            onChange={(e) => handleToggleSharedDevice(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
          />
        </label>
      </div>
    </div>
  );
}
