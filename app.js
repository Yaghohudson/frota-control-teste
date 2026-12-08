const STORAGE_KEY = 'frotacontrol_state_v1';
const PLATFORM_STORAGE_KEY = 'frotacontrol_platform_v2';
const SESSION_STORAGE_KEY = 'frotacontrol_session_v2';
const SIDEBAR_COLLAPSE_KEY = 'frotacontrol_sidebar_collapsed_v1';
const DATA_EPOCH = 'operacional_ferias_se_2026_12_04_v9';
const API_URL = '/api/state';
const FC_SUPABASE_URL = 'https://fcbzwanwvbbddozdvent.supabase.co';
const FC_SUPABASE_KEY = 'sb_publishable_XjqeYMaTvia0QozRPZUDow_I1IawLNb';
let fcSbClient = null;
try {
  if (typeof window !== 'undefined' && window.supabase && typeof window.supabase.createClient === 'function') {
    fcSbClient = window.supabase.createClient(FC_SUPABASE_URL, FC_SUPABASE_KEY);
  }
} catch (_) {}

let cloudSession = null;
let _cloudSyncSuspend = false;
let _cloudSyncTimer = null;
let _cloudSyncInProgress = false;
let _cloudSyncQueued = false;

function isCloudActive() {
  return Boolean(cloudSession && cloudSession.empresa && cloudSession.perfil);
}

const ROLE_CONFIG = {
  admin_master: {
    label: 'Admin Master',
    badge: 'badge-purple',
    desc: 'Controle global multi-empresa e acesso irrestrito a todos os módulos.',
    perms: ['Criar e alternar entre todas as empresas', 'Gerenciar logins, senhas e perfis setoriais', 'Operar Frota, Manutenção, Compras e GR']
  },
  admin: {
    label: 'Admin Empresa',
    badge: 'badge-blue',
    desc: 'Gestão completa da transportadora, equipe e todos os módulos.',
    perms: ['Criar, bloquear, editar e excluir logins da empresa', 'Editar dados da empresa, zerar ou restaurar base', 'Operar Frota, Manutenção, Compras e GR']
  },
  operador: {
    label: 'Operador / Programação',
    badge: 'badge-gray',
    desc: 'Operação diária de pátio, cargas, viagens, descargas, escalas e abertura de solicitações.',
    perms: ['Gerenciar Painel Principal de Frota, Mapa Ao Vivo e sub-painéis', 'Abrir Solicitação Especial (aguardando aprovação da Gestão)', 'Enviar veículos p/ oficina e acompanhar entregas']
  },
  gestao: {
    label: 'Gestão Operacional',
    badge: 'badge-purple',
    desc: 'Aprovação de solicitações especiais (folga/férias) e supervisão operacional.',
    perms: ['Aprovar ou recusar Solicitações Especiais (Folga/Férias)', 'Operar Controle de Frota, Mapa Ao Vivo e histórico operacional', 'Acompanhar indicadores executivos de frota e disponibilidade']
  },
  manutencao: {
    label: 'Manutenção / Oficina',
    badge: 'badge-amber',
    desc: 'Gestão de oficina, serviços, prazos e solicitação de peças.',
    perms: ['Controlar entradas, serviços, prazos e conclusões', 'Solicitar compras de peças para o setor de Compras', 'Imprimir OS e acompanhar entrega de peças']
  },
  compras: {
    label: 'Compras / Suprimentos',
    badge: 'badge-teal',
    desc: 'Cotações, aprovação de Ordens de Compra, fornecedores e entregas.',
    perms: ['Registrar cotações comparativas e aprovar OC', 'Gerenciar fornecedores, prazos e custos por placa', 'Confirmar recebimento na oficina e imprimir OC']
  },
  gr: {
    label: 'Gerenciamento de Risco',
    badge: 'badge-purple',
    desc: 'Checklists GR, rastreamento e liberação de motoristas/veículos.',
    perms: ['Aprovar checklists GR e liberar veículos/motoristas', 'Gerenciar rastreadores, sinal, ANTT e ocorrências', 'Imprimir Ficha / Checklist GR']
  }
};

function getRoleInfo(perfil) {
  if (perfil === 'admin_empresa') return ROLE_CONFIG.admin;
  return ROLE_CONFIG[perfil] || ROLE_CONFIG.operador;
}

function canEditSector(sector) {
  const u = getLoggedUser();
  if (!u) return false;
  if (u.perfil === 'admin_master' || u.perfil === 'admin' || u.perfil === 'admin_empresa') return true;
  if (sector === 'admin') return false;
  if (sector === 'gestao') return u.perfil === 'gestao';
  if (u.perfil === 'gestao') return sector === 'frota' || sector === 'mapa' || sector === 'gestao';
  if (u.perfil === 'operador') return sector === 'frota' || sector === 'manutencao' || sector === 'mapa';
  if (u.perfil === 'manutencao') return sector === 'manutencao' || sector === 'compras_solicitar' || sector === 'compras_receber';
  if (u.perfil === 'compras') return sector === 'compras' || sector === 'compras_solicitar' || sector === 'compras_receber';
  if (u.perfil === 'gr') return sector === 'gr' || sector === 'mapa';
  return false;
}

function canApproveGestao() {
  const u = getLoggedUser();
  return Boolean(u && ['admin_master', 'admin', 'admin_empresa', 'gestao'].includes(u.perfil));
}

function loadSidebarCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function getSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setSession(userId, empresaId) {
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ userId, empresaId }));
  } catch {}
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {}
}

function getLoggedUser() {
  if (isCloudActive()) {
    const p = cloudSession.perfil;
    return {
      id: p.id,
      empresaId: cloudSession.empresa.id,
      nome: p.nome || 'Usuário',
      login: p.email || '',
      email: p.email || '',
      perfil: p.role === 'admin' ? 'admin' : (p.frota_perfil || 'operador'),
      role: p.role || 'operador',
      frotaPerfil: p.frota_perfil || 'operador',
      ativo: p.ativo !== false,
      cloud: true
    };
  }
  const sess = getSession();
  if (!sess || typeof platformState === 'undefined') return null;
  const user = platformState.usuarios.find(u => u.id === sess.userId && u.ativo !== false);
  return user || null;
}

function getCurrentEmpresa() {
  if (isCloudActive()) {
    return platformState?.empresas?.[0] || cloudSession.empresa || null;
  }
  const sess = getSession();
  const user = getLoggedUser();
  if (!user || typeof platformState === 'undefined') return null;
  const targetEmpId = (user.perfil === 'admin_master' && sess?.empresaId) ? sess.empresaId : user.empresaId;
  return platformState.empresas.find(e => e.id === targetEmpId && e.ativa !== false)
    || platformState.empresas.find(e => e.id === user.empresaId)
    || null;
}

function getCurrentUser() {
  const u = getLoggedUser();
  return u ? u.login : '';
}

function isAdmin() {
  const u = getLoggedUser();
  return Boolean(u && (u.perfil === 'admin' || u.perfil === 'admin_master'));
}

function isMaster() {
  const u = getLoggedUser();
  return Boolean(u && u.perfil === 'admin_master');
}

function getUserInitials(name) {
  const clean = (name || 'US').trim();
  if (!clean) return 'US';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function updateOperatorDisplay() {
  const u = getLoggedUser();
  const emp = getCurrentEmpresa();
  const roleText = getRoleInfo(u?.perfil).label;

  const compEl = document.getElementById('sidebar-company-name');
  if (compEl) compEl.textContent = emp ? emp.nome : 'Plataforma';

  const homeCompEl = document.getElementById('home-company-name');
  if (homeCompEl) homeCompEl.textContent = emp ? emp.nome : 'Plataforma';

  const initialsEl = document.getElementById('avatar-initials');
  if (initialsEl) initialsEl.textContent = getUserInitials(u?.nome || u?.login || 'US');

  const dispNameEl = document.getElementById('user-display-name');
  if (dispNameEl) dispNameEl.textContent = u ? u.nome : 'Usuário';

  const dispLoginEl = document.getElementById('user-display-login');
  if (dispLoginEl) dispLoginEl.textContent = u ? `@${u.login} • ${roleText}` : '—';

  const dispCompEl = document.getElementById('user-display-company');
  if (dispCompEl) dispCompEl.textContent = emp ? emp.nome : 'Plataforma';
}

function closeUserDropdown() {
  const menu = document.getElementById('user-dropdown-menu');
  const btn = document.getElementById('user-avatar-btn');
  if (menu) menu.classList.remove('active');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleUserDropdown(e) {
  if (e) {
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    if (typeof e.preventDefault === 'function') e.preventDefault();
  }
  const menu = document.getElementById('user-dropdown-menu');
  const btn = document.getElementById('user-avatar-btn');
  if (!menu) return;
  const willOpen = !menu.classList.contains('active');
  closeAllCardMenus();
  if (willOpen) {
    menu.classList.add('active');
    if (btn) btn.setAttribute('aria-expanded', 'true');
  }
}

function abrirConfiguracoesConta() {
  closeUserDropdown();
  openModal('alterar_senha');
}

function abrirPainelAdminDoMenu() {
  closeUserDropdown();
  if (!isAdmin()) {
    showToast('Apenas administradores têm acesso ao Painel de Admin.');
    return;
  }
  if (currentModule === 'home') {
    lastActiveModule = 'home';
    currentModule = 'frota';
  } else {
    lastActiveModule = currentModule;
  }
  switchView('admin');
}

function logoutDoMenu() {
  closeUserDropdown();
  logout();
}

function isoHoursAgo(h) {
  return new Date(Date.now() - h * 3600 * 1000).toISOString();
}

function isoDaysAgo(d) {
  return new Date(Date.now() - d * 86400 * 1000).toISOString();
}

function ymdFromNow(days) {
  const dt = new Date(Date.now() + days * 86400 * 1000);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const MOTORIZED_CARGO_CATEGORIES = ['Truck', '3/4', 'Fiorino'];

const GR_TECHNOLOGIES_PRESETS = [
  'Rastreador Satelital',
  'Isca / Redundância',
  'Bloqueio Remoto',
  'Trava de Porta',
  'Sensor de 5ª Roda',
  'Câmeras 360°',
  'Botão de Pânico',
  'Telemetria',
  'Termostato / Temp. Digital',
  'Sensor de Porta Frigorífica',
  'Baú / Cabine Blindada'
];

const DEFAULT_GR_CHECKLIST_CAVALO = [
  'Sinal rastreador principal OK',
  'Teste de bloqueio remoto e atuadores',
  'Teste botão de pânico e comunicação',
  'Sensor de porta e desengate operacionais'
];

const DEFAULT_GR_CHECKLIST_CARRETA = [
  'Sinal isca / redundância ativo',
  'Trava de portas traseiras e vedação OK',
  'Integridade do baú / lacres conferida'
];

const DEFAULT_GR_CHECKLIST_FRIGORIFICO = [
  'Sinal rastreador / isca frigorífica ativo',
  'Termostato calibrado e sensor de temperatura OK',
  'Vedação térmica e borrachas das portas OK',
  'Trava de portas traseiras e degelo operacionais'
];

function getDefaultGrChecklistForUnit(unit, kind) {
  if (unit?.tipoBau === 'Baú Frigorífico') return DEFAULT_GR_CHECKLIST_FRIGORIFICO;
  if (kind === 'veiculo' && unit?.categoria === 'Carreta') return DEFAULT_GR_CHECKLIST_CARRETA;
  return DEFAULT_GR_CHECKLIST_CAVALO;
}

function normalizeGrChecklistItems(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(it => it && String(it.item || '').trim())
    .map(it => ({
      id: it.id || genId('grc'),
      item: String(it.item).trim(),
      ok: Boolean(it.ok),
      checkedEm: it.ok ? (it.checkedEm || null) : null,
      checkedPor: it.ok ? (it.checkedPor || '') : ''
    }));
}

function normalizeDriverGr(rawGr, m) {
  const base = rawGr && typeof rawGr === 'object' ? rawGr : {};
  return {
    status: ['apto', 'pendente', 'bloqueado'].includes(base.status) ? base.status : 'apto',
    cpf: String(base.cpf || ''),
    rg: String(base.rg || ''),
    gerenciadora: String(base.gerenciadora || 'Buonny'),
    protocolo: String(base.protocolo || ''),
    pesquisaValidade: String(base.pesquisaValidade || ''),
    cnhValidade: String(base.cnhValidade || ''),
    toxicologicoValidade: String(base.toxicologicoValidade || ''),
    mopp: Boolean(base.mopp),
    cursoBlindado: base.cursoBlindado !== undefined
      ? Boolean(base.cursoBlindado)
      : (m?.cnh === 'EE' && String(m?.obs || '').toLowerCase().includes('blindad')),
    obs: String(base.obs || '')
  };
}

function normalizeVehicleGr(rawGr, unit, kind) {
  const base = rawGr && typeof rawGr === 'object' ? rawGr : {};
  let tecnologias = Array.isArray(base.tecnologias) ? base.tecnologias.filter(Boolean) : [];
  if (!rawGr || !Array.isArray(base.tecnologias)) {
    if (kind === 'cavalo') {
      tecnologias = ['Rastreador Satelital', 'Bloqueio Remoto'];
      if (unit?.especificacao === 'Blindado') tecnologias.push('Baú / Cabine Blindada');
      if (unit?.especificacao === 'Preparado') {
        const prep = parsePreparadoList(unit?.detalhesPreparado);
        prep.forEach(p => { if (!tecnologias.includes(p)) tecnologias.push(p); });
      }
    } else {
      if (unit?.tipoBau === 'Baú Blindado') {
        tecnologias = ['Isca / Redundância', 'Trava de Porta', 'Baú / Cabine Blindada'];
      } else if (unit?.tipoBau === 'Baú Frigorífico') {
        tecnologias = [
          'Termostato / Temp. Digital',
          'Sensor de Porta Frigorífica',
          'Trava de Porta',
          unit?.categoria === 'Carreta' ? 'Isca / Redundância' : 'Rastreador Satelital'
        ];
      } else {
        tecnologias = unit?.categoria === 'Carreta'
          ? ['Trava de Porta']
          : ['Rastreador Satelital', 'Trava de Porta'];
      }
    }
  }
  return {
    status: ['apto', 'pendente', 'bloqueado'].includes(base.status) ? base.status : 'apto',
    rastreadorPrincipal: String(base.rastreadorPrincipal || (kind === 'cavalo' ? 'Sascar Satelital' : '')),
    idRastreador: String(base.idRastreador || ''),
    redundanciaIsca: String(base.redundanciaIsca || ''),
    sinalStatus: ['ok', 'alerta', 'sem_sinal'].includes(base.sinalStatus) ? base.sinalStatus : 'ok',
    tecnologias,
    antt: String(base.antt || ''),
    anttValidade: String(base.anttValidade || ''),
    checklistValidade: String(base.checklistValidade || ''),
    ultimoChecklistEm: base.ultimoChecklistEm || null,
    ultimoChecklistPor: String(base.ultimoChecklistPor || ''),
    checklistItens: normalizeGrChecklistItems(base.checklistItens),
    obs: String(base.obs || '')
  };
}

function buildDefaultRastreamentoConfig() {
  return {
    modo: 'simulador',
    provedor: 'Conexão Teste Gerente (Auto-detect)',
    endpointUrl: '',
    httpMethod: 'GET',
    authTipo: 'sem_chave',
    authHeaderNome: 'Authorization',
    authToken: '',
    usarProxyLocal: true,
    intervaloSeg: 15,
    simuladorAtivo: true,
    sincronizarLocalAtual: true,
    sincronizarGrSinal: true,
    mapaEngine: 'vetorial',
    mapaTileProvider: 'esri_ruas',
    googleMapsApiKey: '',
    googleMapsTraffic: true,
    mapeamentoCampos: {
      rootPath: '',
      idField: 'placa',
      trackerIdField: 'idRastreador',
      latField: 'lat',
      lngField: 'lng',
      speedField: 'velocidade',
      addressField: 'endereco',
      ignitionField: 'ignicao',
      tempField: 'temperatura'
    },
    ultimoSyncEm: null,
    ultimoSyncStatus: 'simulador',
    ultimoSyncMsg: 'Simulador GPS ativo • Aguardando URL de testes',
    ultimoPayloadPreview: ''
  };
}

function normalizeRastreamentoConfig(raw) {
  const def = buildDefaultRastreamentoConfig();
  const base = raw && typeof raw === 'object' ? raw : {};
  const mapBase = base.mapeamentoCampos && typeof base.mapeamentoCampos === 'object' ? base.mapeamentoCampos : {};
  return {
    ...def,
    ...base,
    modo: ['simulador', 'conexao_teste', 'webhook_local'].includes(base.modo) ? base.modo : 'simulador',
    authTipo: ['sem_chave', 'bearer', 'header'].includes(base.authTipo) ? base.authTipo : 'sem_chave',
    httpMethod: ['GET', 'POST'].includes(String(base.httpMethod || 'GET').toUpperCase()) ? String(base.httpMethod || 'GET').toUpperCase() : 'GET',
    intervaloSeg: [0, 10, 15, 30, 60].includes(Number(base.intervaloSeg)) ? Number(base.intervaloSeg) : 15,
    usarProxyLocal: base.usarProxyLocal !== false,
    simuladorAtivo: base.simuladorAtivo !== false,
    sincronizarLocalAtual: base.sincronizarLocalAtual !== false,
    sincronizarGrSinal: base.sincronizarGrSinal !== false,
    mapaEngine: ['vetorial', 'osm'].includes(base.mapaEngine) ? base.mapaEngine : 'vetorial',
    mapaTileProvider: ['google_roadmap', 'google_hybrid', 'google_satellite', 'google_terrain', 'esri_ruas', 'carto_voyager', 'esri_satelite', 'osm'].includes(base.mapaTileProvider) ? base.mapaTileProvider : 'esri_ruas',
    googleMapsApiKey: String(base.googleMapsApiKey || '').trim(),
    googleMapsTraffic: base.googleMapsTraffic !== false,
    mapeamentoCampos: { ...def.mapeamentoCampos, ...mapBase }
  };
}

function makeGrChecklistList(items, allOk = true, daysAgo = 3) {
  return items.map((item, idx) => {
    const ok = allOk ? true : idx < items.length - 1;
    return {
      id: genId('grc'),
      item,
      ok,
      checkedEm: ok ? isoDaysAgo(daysAgo) : null,
      checkedPor: ok ? 'gr.admin' : ''
    };
  });
}

function hydrateDefaultGrDemoData(data) {
  const driverProfiles = {
    m1: { status: 'apto', cpf: '312.445.890-10', rg: '42.118.902-4', gerenciadora: 'Buonny', protocolo: 'BNY-90412', pesquisaValidade: ymdFromNow(75), cnhValidade: ymdFromNow(240), toxicologicoValidade: ymdFromNow(180), mopp: true, cursoBlindado: false, obs: 'Liberado rota Sul/Sudeste' },
    m2: { status: 'apto', cpf: '408.221.654-02', rg: '45.902.114-1', gerenciadora: 'Pamcary', protocolo: 'PMC-33108', pesquisaValidade: ymdFromNow(52), cnhValidade: ymdFromNow(190), toxicologicoValidade: ymdFromNow(95), mopp: false, cursoBlindado: false, obs: '' },
    m3: { status: 'pendente', cpf: '289.110.774-55', rg: '38.774.201-9', gerenciadora: 'Buonny', protocolo: 'BNY-77102', pesquisaValidade: ymdFromNow(4), cnhValidade: ymdFromNow(2), toxicologicoValidade: ymdFromNow(120), mopp: false, cursoBlindado: false, obs: 'CNH e pesquisa GR vencem em poucos dias — acompanhar renovação' },
    m4: { status: 'apto', cpf: '355.908.112-88', rg: '41.330.892-0', gerenciadora: 'Brasrisk', protocolo: 'BRS-11290', pesquisaValidade: ymdFromNow(90), cnhValidade: ymdFromNow(310), toxicologicoValidade: ymdFromNow(220), mopp: true, cursoBlindado: false, obs: '' },
    m5: { status: 'apto', cpf: '198.774.321-40', rg: '33.882.441-5', gerenciadora: 'Pamcary', protocolo: 'PMC-55821', pesquisaValidade: ymdFromNow(110), cnhValidade: ymdFromNow(280), toxicologicoValidade: ymdFromNow(175), mopp: true, cursoBlindado: true, obs: 'Habilitado Bitrem + escolta e carga blindada' },
    m6: { status: 'apto', cpf: '274.512.889-19', rg: '36.994.120-2', gerenciadora: 'Buonny', protocolo: 'BNY-64019', pesquisaValidade: ymdFromNow(40), cnhValidade: ymdFromNow(145), toxicologicoValidade: ymdFromNow(88), mopp: false, cursoBlindado: false, obs: '' },
    m7: { status: 'apto', cpf: '331.664.908-77', rg: '40.551.209-3', gerenciadora: 'OpenTech', protocolo: 'OPT-44012', pesquisaValidade: ymdFromNow(64), cnhValidade: ymdFromNow(230), toxicologicoValidade: ymdFromNow(140), mopp: true, cursoBlindado: true, obs: 'Bitrem rota Sul' },
    m8: { status: 'apto', cpf: '419.302.551-63', rg: '44.210.778-8', gerenciadora: 'Pamcary', protocolo: 'PMC-78102', pesquisaValidade: ymdFromNow(85), cnhValidade: ymdFromNow(260), toxicologicoValidade: ymdFromNow(155), mopp: true, cursoBlindado: true, obs: 'Treinamento carga alto valor completo' },
    m9: { status: 'apto', cpf: '502.119.440-11', rg: '47.331.008-1', gerenciadora: 'Buonny', protocolo: 'BNY-51200', pesquisaValidade: ymdFromNow(48), cnhValidade: ymdFromNow(320), toxicologicoValidade: ymdFromNow(200), mopp: false, cursoBlindado: false, obs: '' },
    m10: { status: 'bloqueado', cpf: '390.812.665-30', rg: '43.619.220-7', gerenciadora: 'Buonny', protocolo: 'BNY-19044', pesquisaValidade: ymdFromNow(-6), cnhValidade: ymdFromNow(110), toxicologicoValidade: ymdFromNow(60), mopp: false, cursoBlindado: false, obs: 'Pesquisa GR vencida há 6 dias — renovar antes da escala' }
  };

  (data.motoristas || []).forEach(m => {
    m.gr = normalizeDriverGr(driverProfiles[m.id] || {}, m);
  });

  const cavProfiles = {
    cv1: { status: 'apto', rastreadorPrincipal: 'Sascar Satelital', idRastreador: 'SSC-99881', redundanciaIsca: 'Omnilink Isca', sinalStatus: 'ok', tecnologias: ['Rastreador Satelital', 'Bloqueio Remoto', 'Câmeras 360°', 'Telemetria'], antt: 'RNTRC 44102930', anttValidade: ymdFromNow(210), checklistValidade: ymdFromNow(18), ultimoChecklistEm: isoDaysAgo(4), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CAVALO, true, 4), obs: 'Preparado completo aprovado pela GR' },
    cv2: { status: 'apto', rastreadorPrincipal: 'Omnilink Satelital', idRastreador: 'OMN-44120', redundanciaIsca: 'Autotrac Isca', sinalStatus: 'ok', tecnologias: ['Rastreador Satelital', 'Isca / Redundância', 'Bloqueio Remoto', 'Botão de Pânico', 'Baú / Cabine Blindada'], antt: 'RNTRC 44102931', anttValidade: ymdFromNow(180), checklistValidade: ymdFromNow(25), ultimoChecklistEm: isoDaysAgo(2), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CAVALO, true, 2), obs: '' },
    cv4: { status: 'pendente', rastreadorPrincipal: 'Sascar Satelital', idRastreador: 'SSC-77550', redundanciaIsca: '', sinalStatus: 'alerta', tecnologias: ['Rastreador Satelital', 'Bloqueio Remoto'], antt: 'RNTRC 44102933', anttValidade: ymdFromNow(160), checklistValidade: ymdFromNow(0), ultimoChecklistEm: isoDaysAgo(14), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CAVALO, false, 14), obs: 'Validar sinal e atuadores após saída da oficina' },
    cv5: { status: 'apto', rastreadorPrincipal: 'Omnilink Satelital', idRastreador: 'OMN-40409', redundanciaIsca: 'Sascar Isca', sinalStatus: 'ok', tecnologias: ['Rastreador Satelital', 'Isca / Redundância', 'Bloqueio Remoto', 'Botão de Pânico', 'Baú / Cabine Blindada'], antt: 'RNTRC 44102935', anttValidade: ymdFromNow(240), checklistValidade: ymdFromNow(22), ultimoChecklistEm: isoDaysAgo(3), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CAVALO, true, 3), obs: '' }
  };

  (data.cavalos || []).forEach(c => {
    const prof = cavProfiles[c.id] || {
      status: 'apto',
      rastreadorPrincipal: 'Sascar Satelital',
      idRastreador: `SSC-${String(c.placa || '').replace(/\W/g, '').slice(-4)}1`,
      sinalStatus: 'ok',
      antt: 'RNTRC 44102900',
      anttValidade: ymdFromNow(190),
      checklistValidade: ymdFromNow(20),
      ultimoChecklistEm: isoDaysAgo(5),
      ultimoChecklistPor: 'gr.monitor',
      checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CAVALO, true, 5)
    };
    c.gr = normalizeVehicleGr(prof, c, 'cavalo');
  });

  const vehProfiles = {
    v4: { status: 'pendente', rastreadorPrincipal: 'Omnilink Carreta', idRastreador: 'OMN-88990', redundanciaIsca: 'Isca LoJack #18', sinalStatus: 'ok', tecnologias: ['Isca / Redundância', 'Trava de Porta', 'Sensor de 5ª Roda', 'Baú / Cabine Blindada'], antt: 'RNTRC 44108899', anttValidade: ymdFromNow(140), checklistValidade: ymdFromNow(1), ultimoChecklistEm: isoDaysAgo(10), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CARRETA, false, 10), obs: 'Conferir trava eletrônica e lacre de porta antes de iniciar viagem' },
    v10: { status: 'apto', rastreadorPrincipal: 'Omnilink Carreta', idRastreador: 'OMN-50501', redundanciaIsca: 'Isca Sascar #04', sinalStatus: 'ok', tecnologias: ['Isca / Redundância', 'Trava de Porta', 'Baú / Cabine Blindada'], antt: 'RNTRC 44105050', anttValidade: ymdFromNow(220), checklistValidade: ymdFromNow(26), ultimoChecklistEm: isoDaysAgo(2), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CARRETA, true, 2), obs: '' },
    v12: { status: 'apto', rastreadorPrincipal: 'Omnilink Carreta', idRastreador: 'OMN-15009', redundanciaIsca: 'Isca Autotrac #09', sinalStatus: 'ok', tecnologias: ['Isca / Redundância', 'Trava de Porta', 'Sensor de 5ª Roda', 'Baú / Cabine Blindada'], antt: 'RNTRC 44101500', anttValidade: ymdFromNow(200), checklistValidade: ymdFromNow(21), ultimoChecklistEm: isoDaysAgo(4), ultimoChecklistPor: 'gr.monitor', checklistItens: makeGrChecklistList(DEFAULT_GR_CHECKLIST_CARRETA, true, 4), obs: '' }
  };

  (data.veiculosCarga || []).forEach(v => {
    const defaultChecklist = v.categoria === 'Carreta' ? DEFAULT_GR_CHECKLIST_CARRETA : DEFAULT_GR_CHECKLIST_CAVALO;
    const prof = vehProfiles[v.id] || {
      status: 'apto',
      rastreadorPrincipal: v.categoria === 'Carreta' ? (v.tipoBau === 'Baú Blindado' ? 'Omnilink Carreta' : 'Sensor / Isca Móvel') : 'Sascar Satelital',
      idRastreador: `GR-${String(v.placa || '').replace(/\W/g, '').slice(-4)}`,
      sinalStatus: 'ok',
      antt: `RNTRC 4410${String(v.placa || '').replace(/\D/g, '').slice(0, 4) || '1000'}`,
      anttValidade: ymdFromNow(180),
      checklistValidade: ymdFromNow(22),
      ultimoChecklistEm: isoDaysAgo(4),
      ultimoChecklistPor: 'gr.monitor',
      checklistItens: makeGrChecklistList(defaultChecklist, true, 4)
    };
    v.gr = normalizeVehicleGr(prof, v, 'veiculo');
  });

  data.grHistorico = [
    {
      id: 'grh_1',
      data: formatNow(),
      tipo: 'checklist',
      acao: 'Checklist Aprovado',
      alvo: 'Cavalo KLM-4412 (Blindado)',
      status: 'apto',
      resumo: '4/4 itens conferidos • Sinal Omnilink OK • Autotrac Isca ativa',
      usuario: 'gr.monitor'
    },
    {
      id: 'grh_2',
      data: formatNow(),
      tipo: 'ficha_motorista',
      acao: 'Bloqueio Preventivo GR',
      alvo: 'Motorista Bruno Costa',
      status: 'bloqueado',
      resumo: 'Pesquisa Buonny expirada — aguardando atualização cadastral',
      usuario: 'admin'
    },
    {
      id: 'grh_3',
      data: formatNow(),
      tipo: 'checklist',
      acao: 'Checklist Pendente',
      alvo: 'Carreta MNO-8899 (B1 Blindado)',
      status: 'pendente',
      resumo: '2/3 itens conferidos • Pendente conferência de lacre e trava antes do embarque',
      usuario: 'gr.monitor'
    }
  ];

  return data;
}

function buildEmptyState() {
  return {
    updatedAt: new Date().toISOString(),
    motoristas: [],
    cavalos: [],
    veiculosCarga: [],
    fornecedores: [],
    compras: [],
    solicitacoesEspeciais: [],
    historico: [],
    grHistorico: [],
    comprasHistorico: [],
    rastreamentoConfig: buildDefaultRastreamentoConfig()
  };
}

function buildSeedGrForUnit(kind, unit, opts = {}) {
  const defaultList = (kind === 'veiculo' && unit.categoria === 'Carreta')
    ? DEFAULT_GR_CHECKLIST_CARRETA
    : DEFAULT_GR_CHECKLIST_CAVALO;
  const allOk = opts.allOk !== false;
  const daysAgo = opts.daysAgo ?? 3;
  return normalizeVehicleGr({
    status: opts.status || 'apto',
    rastreadorPrincipal: opts.rastreador || (unit.categoria === 'Carreta' ? 'Omnilink Carreta' : 'Sascar Satelital'),
    idRastreador: opts.idRastreador || `GR-${String(unit.placa || '').replace(/\W/g, '').slice(-4)}`,
    redundanciaIsca: opts.isca ?? (unit.tipoBau === 'Baú Blindado' || unit.especificacao === 'Blindado' ? 'Isca Omnilink' : ''),
    sinalStatus: opts.sinalStatus || 'ok',
    antt: opts.antt || `RNTRC 4410${String(unit.placa || '').replace(/\D/g, '').slice(0, 4) || '1000'}`,
    anttValidade: ymdFromNow(opts.anttDays ?? 180),
    checklistValidade: ymdFromNow(opts.chkDays ?? 24),
    ultimoChecklistEm: isoDaysAgo(daysAgo),
    ultimoChecklistPor: 'gr.monitor',
    checklistItens: makeGrChecklistList(defaultList, allOk, daysAgo),
    obs: opts.obs || ''
  }, unit, kind);
}

function makeSeedCargoUnit(data, grOpts = {}) {
  const unit = {
    tipoBau: 'Baú Convencional',
    bitremPosicao: '',
    bitremParId: null,
    cavaloId: null,
    motoristaId: null,
    carga: null,
    docVencimento: ymdFromNow(90),
    manutencao: false,
    manutencaoDesde: null,
    ultimaManutencaoEm: isoDaysAgo(20),
    solicitacaoManutencao: null,
    manutencaoAtiva: null,
    historicoManutencao: [],
    obs: '',
    ...data
  };
  unit.gr = buildSeedGrForUnit('veiculo', unit, grOpts);
  return unit;
}

function makeSeedCavalo(data, grOpts = {}) {
  const cav = {
    especificacao: 'Convencional',
    detalhesPreparado: '',
    motoristaId: null,
    status: 'disponivel',
    docVencimento: ymdFromNow(90),
    manutencaoDesde: null,
    ultimaManutencaoEm: isoDaysAgo(25),
    solicitacaoManutencao: null,
    manutencaoAtiva: null,
    historicoManutencao: [],
    obs: '',
    ...data
  };
  cav.gr = buildSeedGrForUnit('cavalo', cav, grOpts);
  return cav;
}

function buildDefaultState() {
  const motoristas = [
    {
      id: 'm1', nome: 'Carlos Mendes', telefone: '(11) 99811-2233', cnh: 'EE', status: 'em_viagem',
      ultimaFolgaEm: isoDaysAgo(10), folgaInicioEm: null,
      registrosTempo: [
        { id: 'rt1', tipo: 'folga', inicioEm: isoDaysAgo(12), fimEm: isoDaysAgo(10), encerramento: 'Retornou da folga', obs: 'Folga de escala', registradoPor: 'admin' }
      ],
      compromissos: [{ id: 'cp1', data: ymdFromNow(5), descricao: 'Exame periódico às 09:00' }],
      obs: 'Habilitado Bitrem e carga blindada',
      gr: { status: 'apto', cpf: '312.445.890-10', rg: '42.118.902-4', gerenciadora: 'Buonny', protocolo: 'BNY-90412', pesquisaValidade: ymdFromNow(75), cnhValidade: ymdFromNow(240), toxicologicoValidade: ymdFromNow(180), mopp: true, cursoBlindado: true, obs: 'Liberado rota Sul/Sudeste' }
    },
    {
      id: 'm2', nome: 'Marcos Silva', telefone: '(11) 99633-4455', cnh: 'E', status: 'disponivel',
      ultimaFolgaEm: isoDaysAgo(16), folgaInicioEm: null, registrosTempo: [],
      compromissos: [{ id: 'cp2', data: ymdFromNow(2), descricao: 'Renovação CNH - Poupatempo' }],
      obs: 'Priorizar folga no próximo retorno',
      gr: { status: 'pendente', cpf: '289.110.774-55', rg: '38.774.201-9', gerenciadora: 'Buonny', protocolo: 'BNY-77102', pesquisaValidade: ymdFromNow(4), cnhValidade: ymdFromNow(2), toxicologicoValidade: ymdFromNow(120), mopp: false, cursoBlindado: false, obs: 'Pesquisa GR e CNH vencem em poucos dias' }
    },
    {
      id: 'm3', nome: 'Thiago Souza', telefone: '(11) 99544-5566', cnh: 'E', status: 'em_viagem',
      ultimaFolgaEm: isoDaysAgo(6), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: '',
      gr: { status: 'apto', cpf: '408.221.654-02', rg: '45.902.114-1', gerenciadora: 'Pamcary', protocolo: 'PMC-33108', pesquisaValidade: ymdFromNow(85), cnhValidade: ymdFromNow(210), toxicologicoValidade: ymdFromNow(150), mopp: true, cursoBlindado: false, obs: '' }
    },
    {
      id: 'm4', nome: 'Roberto Alves', telefone: '(11) 99366-7788', cnh: 'D', status: 'folga',
      ultimaFolgaEm: isoDaysAgo(1), folgaInicioEm: isoDaysAgo(1), registrosTempo: [], compromissos: [],
      obs: 'Retorno amanhã 08:00',
      gr: { status: 'apto', cpf: '355.908.112-88', rg: '41.330.892-0', gerenciadora: 'Brasrisk', protocolo: 'BRS-11290', pesquisaValidade: ymdFromNow(60), cnhValidade: ymdFromNow(190), toxicologicoValidade: ymdFromNow(140), mopp: false, cursoBlindado: false, obs: '' }
    },
    {
      id: 'm5', nome: 'Bruno Costa', telefone: '(11) 98944-6655', cnh: 'C', status: 'disponivel',
      ultimaFolgaEm: isoDaysAgo(4), folgaInicioEm: null, registrosTempo: [], compromissos: [],
      obs: 'Aguardando atualização GR',
      gr: { status: 'bloqueado', cpf: '390.812.665-30', rg: '43.619.220-7', gerenciadora: 'Buonny', protocolo: 'BNY-19044', pesquisaValidade: ymdFromNow(-6), cnhValidade: ymdFromNow(110), toxicologicoValidade: ymdFromNow(60), mopp: false, cursoBlindado: false, obs: 'Pesquisa GR vencida — atualizar antes da viagem' }
    }
  ].map(m => ({ ...m, gr: normalizeDriverGr(m.gr, m) }));

  const cavalos = [
    makeSeedCavalo({ id: 'cv1', placa: 'ABC-1001', modelo: 'Volvo FH 540', especificacao: 'Preparado', detalhesPreparado: 'Câmeras 360°, Estribo, Escada', docVencimento: ymdFromNow(65) }, { chkDays: 25 }),
    makeSeedCavalo({ id: 'cv2', placa: 'ABC-1002', modelo: 'Scania R450', especificacao: 'Blindado', docVencimento: ymdFromNow(90) }, { rastreador: 'Omnilink Satelital', chkDays: 22 }),
    makeSeedCavalo({
      id: 'cv3', placa: 'ABC-1003', modelo: 'DAF XF 530', especificacao: 'Convencional', docVencimento: ymdFromNow(10), ultimaManutencaoEm: isoDaysAgo(42),
      solicitacaoManutencao: {
        id: 'sol_cv3', dataSolicitacaoEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(3),
        tipoManutencao: 'Corretiva', motivo: 'Troca pastilha de freio', urgencia: 'alta', solicitante: 'manutencao',
        servicos: [
          { id: 'svc_cv3_1', descricao: 'Trocar pastilhas e discos dianteiros', aprovado: false, aprovadoEm: null, aprovadoPor: '' },
          { id: 'svc_cv3_2', descricao: 'Testar válvulas pneumáticas', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      }
    }, { status: 'pendente', sinalStatus: 'alerta', allOk: false, chkDays: 0, obs: 'Conferir sinal e item pendente' }),
    makeSeedCavalo({
      id: 'cv4', placa: 'ABC-1004', modelo: 'MB Actros 2651', especificacao: 'Convencional', status: 'manutencao', docVencimento: ymdFromNow(-3), manutencaoDesde: isoDaysAgo(2), ultimaManutencaoEm: isoDaysAgo(48),
      manutencaoAtiva: {
        id: 'mnt_cv4', solicitadaEm: isoDaysAgo(4), entradaEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(2), esperaMs: 2 * 86400000,
        tipoManutencao: 'Mecânica / Motor', motivo: 'Troca de embreagem e revisão freios', urgencia: 'alta', diasSemManutAntes: 46, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
        servicos: [
          { id: 's_cv4_1', descricao: 'Substituir kit de embreagem', aprovado: true, aprovadoEm: isoDaysAgo(1), aprovadoPor: 'admin' },
          { id: 's_cv4_2', descricao: 'Revisar cuícas e lonas de freio', aprovado: true, aprovadoEm: isoHoursAgo(8), aprovadoPor: 'admin' },
          { id: 's_cv4_3', descricao: 'Teste de rodagem e sangria', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      },
      obs: 'Troca de embreagem e revisão freios'
    }, { chkDays: 20 }),
    makeSeedCavalo({
      id: 'cv5', placa: 'ABC-1005', modelo: 'Volvo FH 460', especificacao: 'Blindado', docVencimento: ymdFromNow(110), ultimaManutencaoEm: isoDaysAgo(16),
      historicoManutencao: [
        { id: 'hm_cv5_1', solicitadaEm: isoDaysAgo(18), entradaEm: isoDaysAgo(17), saidaEm: isoDaysAgo(16), prazoConclusao: ymdFromNow(-15), noPrazo: true, esperaMs: 86400000, duracaoMs: 86400000, tipoManutencao: 'Preventiva', motivo: 'Revisão preventiva 50 mil km', urgencia: 'preventiva', diasSemManutAntes: 35, tipoEntrada: 'solicitada', servicos: [{ id: 's_h_cv5', descricao: 'Troca de óleo e filtros', aprovado: true, aprovadoEm: isoDaysAgo(16), aprovadoPor: 'admin' }], obsConclusao: 'Concluída no prazo', solicitadoPor: 'manutencao', entradaPor: 'admin', concluidoPor: 'admin' }
      ]
    }, { rastreador: 'Omnilink Satelital', chkDays: 28 })
  ];

  const veiculosCarga = [
    // 5 Carretas
    makeSeedCargoUnit({ id: 'car1', categoria: 'Carreta', subtipo: 'Baú 3 Eixos', placa: 'CAR-2001', status: 'vazia', localAtual: 'Pátio Central - Doca 01', docVencimento: ymdFromNow(80) }, { chkDays: 25 }),
    makeSeedCargoUnit({
      id: 'car2', categoria: 'Carreta', subtipo: 'Baú 3 Eixos', placa: 'CAR-2002', status: 'carregada', tipoBau: 'Baú Blindado', localAtual: 'Pátio Central - Doca 03', cavaloId: 'cv5', docVencimento: ymdFromNow(95),
      carga: { identificacao: 'NF 5010 • Eletrônicos Alto Valor', volume: '38 m³', peso: '18.000 kg', destino: 'CD Curitiba', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(4) }
    }, { chkDays: 24 }),
    makeSeedCargoUnit({
      id: 'car3', categoria: 'Carreta', subtipo: 'Bitrem Dianteiro', placa: 'CAR-2003', status: 'em_viagem', tipoBau: 'Baú Blindado', bitremPosicao: 'B1', bitremParId: 'car4', localAtual: 'Em trânsito', cavaloId: 'cv2', motoristaId: 'm1', docVencimento: ymdFromNow(105),
      carga: { identificacao: 'NF 5022 • Carga Segurada (B1+B2)', volume: '72 m³', peso: '34.000 kg', destino: 'CD Porto Alegre', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(6), saidaEm: formatNow(), saidaTimestamp: isoHoursAgo(4) }
    }, { chkDays: 21 }),
    makeSeedCargoUnit({ id: 'car4', categoria: 'Carreta', subtipo: 'Bitrem Traseiro', placa: 'CAR-2004', status: 'vazia', bitremPosicao: 'B2', localAtual: 'Acoplada em viagem com B1', docVencimento: ymdFromNow(105) }, { chkDays: 21 }),
    makeSeedCargoUnit({
      id: 'car5', categoria: 'Carreta', tipoBau: 'Baú Frigorífico', subtipo: 'Baú Frigorífico', placa: 'CAR-2005', status: 'vazia', localAtual: 'Oficina Interna - Box 01', manutencao: true, manutencaoDesde: isoDaysAgo(1), docVencimento: ymdFromNow(45),
      manutencaoAtiva: {
        id: 'mnt_car5', solicitadaEm: isoDaysAgo(2), entradaEm: isoDaysAgo(1), prazoConclusao: ymdFromNow(2), esperaMs: 86400000,
        tipoManutencao: 'Refrigeração / Baú', motivo: 'Ajuste vedação e termostato', urgencia: 'media', diasSemManutAntes: 28, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
        servicos: [
          { id: 's_car5_1', descricao: 'Trocar borracha de vedação das portas', aprovado: true, aprovadoEm: isoHoursAgo(5), aprovadoPor: 'admin' },
          { id: 's_car5_2', descricao: 'Calibrar sensor do termostato', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      }
    }, { status: 'pendente', allOk: false, chkDays: 0 }),

    // 5 Trucks
    makeSeedCargoUnit({ id: 'trk1', categoria: 'Truck', subtipo: 'Baú Seco 8m', placa: 'TRK-3001', status: 'vazia', localAtual: 'Pátio Central - Vaga 02', docVencimento: ymdFromNow(75) }, { chkDays: 26 }),
    makeSeedCargoUnit({
      id: 'trk2', categoria: 'Truck', subtipo: 'Baú Sider 8,5m', placa: 'TRK-3002', status: 'carregada', localAtual: 'Doca 04 - Expedição', docVencimento: ymdFromNow(10),
      solicitacaoManutencao: {
        id: 'sol_trk2', dataSolicitacaoEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(3),
        tipoManutencao: 'Preventiva', motivo: 'Revisão freios e suspensão', urgencia: 'media', solicitante: 'manutencao',
        servicos: [{ id: 's_trk2_1', descricao: 'Inspecionar lonas de freio e molas', aprovado: false, aprovadoEm: null, aprovadoPor: '' }]
      },
      carga: { identificacao: 'NF 5110 • Bebidas e Varejo', volume: '24 m³', peso: '9.200 kg', destino: 'CD Campinas', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(3) }
    }, { status: 'pendente', allOk: true, chkDays: 0, obs: 'Checklist conferido — aguardando aprovação GR' }),
    makeSeedCargoUnit({
      id: 'trk3', categoria: 'Truck', tipoBau: 'Baú Frigorífico', subtipo: 'Baú Refrigerado', placa: 'TRK-3003', status: 'em_viagem', localAtual: 'Em trânsito', motoristaId: 'm3', docVencimento: ymdFromNow(130),
      carga: { identificacao: 'NF 5125 • Insumos Médicos', volume: '22 m³', peso: '8.400 kg', destino: 'Belo Horizonte - MG', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(5), saidaEm: formatNow(), saidaTimestamp: isoHoursAgo(3) }
    }, { chkDays: 23 }),
    makeSeedCargoUnit({ id: 'trk4', categoria: 'Truck', subtipo: 'Baú Seco 8m', placa: 'TRK-3004', status: 'vazia', localAtual: 'Filial Guarulhos - Vaga 04', docVencimento: ymdFromNow(120) }, { chkDays: 29 }),
    makeSeedCargoUnit({
      id: 'trk5', categoria: 'Truck', subtipo: 'Baú Carga Seca', placa: 'TRK-3005', status: 'vazia', localAtual: 'Oficina Interna - Box 02', manutencao: true, manutencaoDesde: isoDaysAgo(3), docVencimento: ymdFromNow(60),
      manutencaoAtiva: {
        id: 'mnt_trk5', solicitadaEm: isoDaysAgo(5), entradaEm: isoDaysAgo(3), prazoConclusao: ymdFromNow(-1), esperaMs: 2 * 86400000,
        tipoManutencao: 'Corretiva', motivo: 'Revisão diferencial e rolamentos', urgencia: 'alta', diasSemManutAntes: 45, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'lucas',
        servicos: [
          { id: 's_trk5_1', descricao: 'Trocar retentor e óleo do diferencial', aprovado: false, aprovadoEm: null, aprovadoPor: '' },
          { id: 's_trk5_2', descricao: 'Inspecionar rolamentos do cubo', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      }
    }, { chkDays: 19 }),

    // 5 Veículos 3/4
    makeSeedCargoUnit({ id: 'tqr1', categoria: '3/4', subtipo: 'Baú Seco 5,5m', placa: 'TQR-4001', status: 'vazia', localAtual: 'Pátio Central - Vaga 05', docVencimento: ymdFromNow(90) }, { chkDays: 27 }),
    makeSeedCargoUnit({
      id: 'tqr2', categoria: '3/4', tipoBau: 'Baú Frigorífico', subtipo: 'Baú Frigorífico 5m', placa: 'TQR-4002', status: 'carregada', localAtual: 'Doca 02 - Expedição', docVencimento: ymdFromNow(65),
      carga: { identificacao: 'NF 5204 • Perecíveis', volume: '14 m³', peso: '3.100 kg', destino: 'Sorocaba - SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(2) }
    }, { chkDays: 22 }),
    makeSeedCargoUnit({
      id: 'tqr3', categoria: '3/4', subtipo: 'Baú Carga Seca', placa: 'TQR-4003', status: 'carregada', localAtual: 'Doca 05 - Expedição', docVencimento: ymdFromNow(50),
      carga: { identificacao: 'NF 5218 • Peças Automotivas', volume: '12 m³', peso: '2.800 kg', destino: 'Jundiaí - SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(3) }
    }, { chkDays: 20 }),
    makeSeedCargoUnit({ id: 'tqr4', categoria: '3/4', subtipo: 'Baú Seco 5m', placa: 'TQR-4004', status: 'vazia', localAtual: 'Filial Betim - Pátio B', docVencimento: ymdFromNow(140) }, { chkDays: 24 }),
    makeSeedCargoUnit({
      id: 'tqr5', categoria: '3/4', subtipo: 'Baú Seco 5,5m', placa: 'TQR-4005', status: 'vazia', localAtual: 'Oficina Interna - Box 03', manutencao: true, manutencaoDesde: isoDaysAgo(2), docVencimento: ymdFromNow(85),
      manutencaoAtiva: {
        id: 'mnt_tqr5', solicitadaEm: isoDaysAgo(4), entradaEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(1), esperaMs: 2 * 86400000,
        tipoManutencao: 'Elétrica', motivo: 'Revisão chicote e iluminação do baú', urgencia: 'media', diasSemManutAntes: 40, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
        servicos: [
          { id: 's_tqr5_1', descricao: 'Refazer chicote da lanterna traseira', aprovado: true, aprovadoEm: isoDaysAgo(1), aprovadoPor: 'admin' },
          { id: 's_tqr5_2', descricao: 'Trocar fusíveis e relé interno do baú', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      },
      historicoManutencao: [
        { id: 'hm_tqr5_1', solicitadaEm: isoDaysAgo(43), entradaEm: isoDaysAgo(42), saidaEm: isoDaysAgo(41), prazoConclusao: ymdFromNow(-40), noPrazo: true, esperaMs: 86400000, duracaoMs: 86400000, tipoManutencao: 'Preventiva', motivo: 'Troca de óleo e filtros', urgencia: 'preventiva', diasSemManutAntes: 30, tipoEntrada: 'solicitada', servicos: [{ id: 's_h_tqr5', descricao: 'Troca de óleo 10 mil km', aprovado: true, aprovadoEm: isoDaysAgo(41), aprovadoPor: 'admin' }], obsConclusao: 'Concluída dentro do prazo', solicitadoPor: 'manutencao', entradaPor: 'lucas', concluidoPor: 'admin' }
      ]
    }, { chkDays: 18 })
  ];

  const fornecedores = [
    { id: 'forn_1', nome: 'AutoPeças Paulista Diesel', cnpj: '14.220.891/0001-32', contato: 'Marcos / Balcão', telefone: '(11) 3662-4410', categoria: 'Mecânica & Freios', prazoPadraoDias: 2, obs: 'Entrega expressa Grande SP' },
    { id: 'forn_2', nome: 'Sul Peças Pesadas', cnpj: '28.514.009/0001-18', contato: 'Camila Vendas', telefone: '(41) 3345-8820', categoria: 'Transmissão & Diferencial', prazoPadraoDias: 3, obs: 'Peças originais Volvo/Scania/MB' },
    { id: 'forn_3', nome: 'TruckFrio Refrigeração', cnpj: '33.890.120/0001-45', contato: 'Renato Técnico', telefone: '(11) 4421-9055', categoria: 'Refrigeração / Baú', prazoPadraoDias: 2, obs: 'Termostatos, vedação e compressores' },
    { id: 'forn_4', nome: 'EletroTruck Diagnóstico', cnpj: '19.442.710/0001-74', contato: 'Eduardo', telefone: '(19) 3251-6700', categoria: 'Elétrica & Sensores', prazoPadraoDias: 1, obs: 'Chicotes, relés, módulo ABS/EBS' },
    { id: 'forn_5', nome: 'Blindados & Travas BR', cnpj: '41.708.332/0001-09', contato: 'Patrícia Comercial', telefone: '(11) 2980-1122', categoria: 'Segurança / Baú Blindado', prazoPadraoDias: 3, obs: 'Travas eletrônicas, dobradiças e lacres' }
  ];

  const compras = [
    {
      id: 'cmp_1',
      numero: 'OC-2026-001',
      kind: 'cavalo',
      unitId: 'cv4',
      placaLabel: 'Cavalo ABC-1004 (MB Actros 2651)',
      servicoId: 's_cv4_3',
      servicoDesc: 'Teste de rodagem e sangria',
      item: 'Sensor de pressão pneumática + fluido de freio DOT4',
      categoriaPeca: 'Freios & Pneumática',
      quantidade: 2,
      unidade: 'Kit',
      urgencia: 'parado',
      status: 'solicitada',
      solicitadaEm: isoHoursAgo(6),
      solicitadoPor: 'manutencao',
      cotacoes: [],
      fornecedorId: '',
      fornecedorNome: '',
      valorAprovado: 0,
      aprovadaEm: null,
      aprovadaPor: '',
      transitoEm: null,
      previsaoEntrega: ymdFromNow(2),
      entregueEm: null,
      recebidoPor: '',
      nfNumero: '',
      obs: 'Cavalo parado na oficina aguardando cotação urgente'
    },
    {
      id: 'cmp_2',
      numero: 'OC-2026-002',
      kind: 'veiculo',
      unitId: 'car5',
      placaLabel: 'Carreta CAR-2005 (Baú Frigorífico)',
      servicoId: 's_car5_2',
      servicoDesc: 'Calibrar sensor do termostato',
      item: 'Sensor digital de temperatura + relé controlador',
      categoriaPeca: 'Refrigeração / Baú',
      quantidade: 1,
      unidade: 'Conjunto',
      urgencia: 'parado',
      status: 'cotacao',
      solicitadaEm: isoDaysAgo(1),
      solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_2_1', fornecedorId: 'forn_3', fornecedorNome: 'TruckFrio Refrigeração', valorUnit: 680, frete: 40, prazoDias: 1, obs: 'Pronta entrega SP', escolhida: true },
        { id: 'cot_2_2', fornecedorId: 'forn_4', fornecedorNome: 'EletroTruck Diagnóstico', valorUnit: 750, frete: 0, prazoDias: 2, obs: 'Sob encomenda', escolhida: false }
      ],
      fornecedorId: 'forn_3',
      fornecedorNome: 'TruckFrio Refrigeração',
      valorAprovado: 720,
      aprovadaEm: null,
      aprovadaPor: '',
      transitoEm: null,
      previsaoEntrega: ymdFromNow(1),
      entregueEm: null,
      recebidoPor: '',
      nfNumero: '',
      obs: 'Comparativo pronto para aprovação da OC'
    },
    {
      id: 'cmp_3',
      numero: 'OC-2026-003',
      kind: 'veiculo',
      unitId: 'trk5',
      placaLabel: 'Truck TRK-3005 (Baú Carga Seca)',
      servicoId: 's_trk5_1',
      servicoDesc: 'Trocar retentor e óleo do diferencial',
      item: 'Kit retentor eixo traseiro + 12L óleo 85W140',
      categoriaPeca: 'Transmissão & Diferencial',
      quantidade: 1,
      unidade: 'Kit',
      urgencia: 'parado',
      status: 'aprovada',
      solicitadaEm: isoDaysAgo(3),
      solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_3_1', fornecedorId: 'forn_2', fornecedorNome: 'Sul Peças Pesadas', valorUnit: 1120, frete: 60, prazoDias: 2, obs: 'Original ZF', escolhida: true },
        { id: 'cot_3_2', fornecedorId: 'forn_1', fornecedorNome: 'AutoPeças Paulista Diesel', valorUnit: 1290, frete: 0, prazoDias: 3, obs: '', escolhida: false }
      ],
      fornecedorId: 'forn_2',
      fornecedorNome: 'Sul Peças Pesadas',
      valorAprovado: 1180,
      aprovadaEm: isoDaysAgo(2),
      aprovadaPor: 'admin',
      transitoEm: null,
      previsaoEntrega: ymdFromNow(1),
      entregueEm: null,
      recebidoPor: '',
      nfNumero: '',
      obs: 'Pedido emitido ao fornecedor'
    },
    {
      id: 'cmp_4',
      numero: 'OC-2026-004',
      kind: 'veiculo',
      unitId: 'tqr5',
      placaLabel: '3/4 TQR-4005 (Baú Seco 5,5m)',
      servicoId: 's_tqr5_2',
      servicoDesc: 'Trocar fusíveis e relé interno do baú',
      item: 'Caixa de relés auxiliares + jogo fusíveis LED 24V',
      categoriaPeca: 'Elétrica & Sensores',
      quantidade: 2,
      unidade: 'Kit',
      urgencia: 'normal',
      status: 'transito',
      solicitadaEm: isoDaysAgo(2),
      solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_4_1', fornecedorId: 'forn_4', fornecedorNome: 'EletroTruck Diagnóstico', valorUnit: 210, frete: 25, prazoDias: 1, obs: 'Motoboy expresso', escolhida: true }
      ],
      fornecedorId: 'forn_4',
      fornecedorNome: 'EletroTruck Diagnóstico',
      valorAprovado: 445,
      aprovadaEm: isoDaysAgo(1),
      aprovadaPor: 'admin',
      transitoEm: isoHoursAgo(5),
      previsaoEntrega: ymdFromNow(0),
      entregueEm: null,
      recebidoPor: '',
      nfNumero: 'NF-98412',
      obs: 'Despachada — entrega prevista hoje na oficina'
    },
    {
      id: 'cmp_5',
      numero: 'OC-2026-005',
      kind: 'cavalo',
      unitId: 'cv5',
      placaLabel: 'Cavalo ABC-1005 (Volvo FH 460)',
      servicoId: '',
      servicoDesc: 'Revisão preventiva 50 mil km',
      item: 'Kit filtros (óleo, diesel, separador) + 32L lubrificante 15W40',
      categoriaPeca: 'Preventiva / Lubrificantes',
      quantidade: 1,
      unidade: 'Kit',
      urgencia: 'preventiva',
      status: 'entregue',
      solicitadaEm: isoDaysAgo(18),
      solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_5_1', fornecedorId: 'forn_1', fornecedorNome: 'AutoPeças Paulista Diesel', valorUnit: 1450, frete: 0, prazoDias: 1, obs: 'Entrega gratuita', escolhida: true }
      ],
      fornecedorId: 'forn_1',
      fornecedorNome: 'AutoPeças Paulista Diesel',
      valorAprovado: 1450,
      aprovadaEm: isoDaysAgo(17),
      aprovadaPor: 'admin',
      transitoEm: isoDaysAgo(17),
      previsaoEntrega: ymdFromNow(-16),
      entregueEm: isoDaysAgo(17),
      recebidoPor: 'admin',
      nfNumero: 'NF-97105',
      obs: 'Entregue dentro do prazo e aplicada na revisão'
    }
  ];

  const comprasHistorico = [
    {
      id: 'ch_1',
      data: formatNow(),
      tipo: 'entrega',
      acao: 'Peça Entregue na Oficina',
      numero: 'OC-2026-005',
      alvo: 'Cavalo ABC-1005 (Volvo FH 460)',
      valor: 1450,
      fornecedor: 'AutoPeças Paulista Diesel',
      resumo: 'NF-97105 • Kit filtros e lubrificante entregue no prazo',
      usuario: 'admin'
    },
    {
      id: 'ch_2',
      data: formatNow(),
      tipo: 'transito',
      acao: 'Pedido em Trânsito',
      numero: 'OC-2026-004',
      alvo: '3/4 TQR-4005 (Baú Seco 5,5m)',
      valor: 445,
      fornecedor: 'EletroTruck Diagnóstico',
      resumo: 'NF-98412 • Previsão de entrega hoje para serviço elétrico',
      usuario: 'admin'
    }
  ];

  return {
    updatedAt: new Date().toISOString(),
    motoristas,
    cavalos,
    veiculosCarga,
    fornecedores,
    compras,
    historico: [],
    grHistorico: [],
    comprasHistorico
  };
}

function makeScenarioDriverGr(driver, opts = {}) {
  const days = opts.days ?? 4;
  return normalizeDriverGr({
    status: opts.status || 'apto',
    cpf: opts.cpf || '111.222.333-44',
    rg: opts.rg || '44.555.666-7',
    gerenciadora: opts.gerenciadora || 'Buonny',
    protocolo: opts.protocolo || `GR-${String(driver.id || '00').toUpperCase()}`,
    pesquisaValidade: opts.pesquisaValidade || ymdFromNow(opts.pesqDays ?? 60),
    cnhValidade: opts.cnhValidade || ymdFromNow(opts.cnhDays ?? 300),
    toxicologicoValidade: opts.toxicologicoValidade || ymdFromNow(opts.toxDays ?? 180),
    mopp: Boolean(opts.mopp),
    cursoBlindado: Boolean(opts.cursoBlindado),
    obs: opts.obs || ''
  }, driver);
}

function makeScenarioUnitGr(unit, kind, opts = {}) {
  const days = opts.days ?? 20;
  const chkList = getDefaultGrChecklistForUnit(unit, kind);
  return normalizeVehicleGr({
    status: opts.status || 'apto',
    rastreadorPrincipal: opts.rastreadorPrincipal || (unit.tipoBau === 'Baú Frigorífico' ? 'Sascar Cold Satelital' : 'Sascar Satelital'),
    idRastreador: opts.idRastreador || `ID-${String(unit.placa || '000').replace(/[^A-Z0-9]/gi, '')}`,
    redundanciaIsca: opts.redundanciaIsca || (unit.categoria === 'Carreta' ? 'Omnilink Isca' : ''),
    sinalStatus: opts.sinalStatus || 'ok',
    antt: opts.antt || (unit.categoria === 'Fiorino' ? '' : 'RNTRC 44109900'),
    anttValidade: opts.anttValidade || ymdFromNow(180),
    checklistValidade: opts.checklistValidade || ymdFromNow(days),
    ultimoChecklistEm: isoDaysAgo(opts.chkAgo ?? 3),
    ultimoChecklistPor: 'gr.monitor',
    checklistItens: makeGrChecklistList(chkList, opts.allOk !== false, opts.chkAgo ?? 3),
    obs: opts.obs || ''
  }, unit, kind);
}

function buildMescladaState() {
  const base = buildDefaultState();
  const m6 = {
    id: 'm6', nome: 'Rafael Fiorino', telefone: '(11) 99120-4455', cnh: 'B', status: 'disponivel',
    ultimaFolgaEm: isoDaysAgo(2), folgaInicioEm: null, feriasInicioEm: null, feriasFimPrevista: '',
    registrosTempo: [], compromissos: [],
    obs: 'Entregas urbanas rápidas (somente Fiorino)'
  };
  m6.gr = makeScenarioDriverGr(m6, { cpf: '321.654.987-00' });
  const m7 = {
    id: 'm7', nome: 'Eduardo Rocha', telefone: '(11) 99010-8877', cnh: 'D', status: 'ferias',
    ultimaFolgaEm: isoDaysAgo(14), folgaInicioEm: null, feriasInicioEm: isoDaysAgo(4), feriasFimPrevista: ymdFromNow(11),
    registrosTempo: [], compromissos: [],
    obs: 'Férias anuais programadas (15 dias)'
  };
  m7.gr = makeScenarioDriverGr(m7, { cpf: '456.789.123-00' });
  const fior1 = {
    id: 'fior1', categoria: 'Fiorino', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
    subtipo: 'Fiat Fiorino Furgão 1.4', placa: 'FIO-5001', status: 'vazia',
    localAtual: 'Pátio Central - Vaga Leves 01', docVencimento: ymdFromNow(110),
    manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(12),
    solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [],
    obs: '', cavaloId: null, motoristaId: null, carga: null
  };
  fior1.gr = makeScenarioUnitGr(fior1, 'veiculo', { days: 22 });
  base.motoristas.push(m6, m7);
  base.veiculosCarga.push(fior1);
  base.solicitacoesEspeciais = [
    {
      id: 'se_seed_1',
      numero: 'SE-2026-001',
      motoristaId: 'm4',
      motoristaNome: 'Roberto Alves',
      statusOrigem: 'folga',
      motivo: 'Demanda extra urgente em janela noturna para Truck Jundiaí — motorista titular em manutenção',
      urgencia: 'alta',
      veiculoId: 'trk1',
      veiculoLabel: 'Truck TRK-3001',
      solicitadoEm: isoHoursAgo(3),
      solicitadoPor: 'lucas',
      solicitadoPorNome: 'Lucas Operação',
      status: 'pendente',
      decididoEm: null,
      decididoPor: '',
      decisaoObs: ''
    }
  ];
  return base;
}

function buildSecoTruckFiorinoState() {
  const motoristas = [
    { id: 'seco_m1', nome: 'Bruno Martins', telefone: '(11) 98111-1001', cnh: 'B', status: 'disponivel', ultimaFolgaEm: isoDaysAgo(3), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Rota expressa Fiorino zona oeste' },
    { id: 'seco_m2', nome: 'Camila Ferreira', telefone: '(11) 98222-1002', cnh: 'B', status: 'em_viagem', ultimaFolgaEm: isoDaysAgo(6), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Ultima milha urbano Fiorino' },
    { id: 'seco_m3', nome: 'Felipe Andrade', telefone: '(11) 98333-1003', cnh: 'C', status: 'disponivel', ultimaFolgaEm: isoDaysAgo(4), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Truck Carga Seca regional SP' },
    { id: 'seco_m4', nome: 'Gustavo Nogueira', telefone: '(11) 98444-1004', cnh: 'D', status: 'disponivel', ultimaFolgaEm: isoDaysAgo(8), folgaInicioEm: null, registrosTempo: [], compromissos: [{ id: 'seco_cp1', data: ymdFromNow(4), descricao: 'Renovação toxicológico' }], obs: 'Pendência cadastral GR p/ aprovação' },
    { id: 'seco_m5', nome: 'Rodrigo Tavares', telefone: '(11) 98555-1005', cnh: 'C', status: 'folga', ultimaFolgaEm: isoDaysAgo(1), folgaInicioEm: isoDaysAgo(1), registrosTempo: [], compromissos: [], obs: 'Retorna amanhã 07:00' },
    { id: 'seco_m6', nome: 'Vanessa Lima', telefone: '(11) 98666-1006', cnh: 'C', status: 'ferias', ultimaFolgaEm: isoDaysAgo(10), folgaInicioEm: null, feriasInicioEm: isoDaysAgo(2), feriasFimPrevista: ymdFromNow(12), registrosTempo: [], compromissos: [], obs: 'Férias programadas 14 dias' }
  ];
  motoristas[0].gr = makeScenarioDriverGr(motoristas[0]);
  motoristas[1].gr = makeScenarioDriverGr(motoristas[1]);
  motoristas[2].gr = makeScenarioDriverGr(motoristas[2]);
  motoristas[3].gr = makeScenarioDriverGr(motoristas[3], { status: 'pendente', pesqDays: 1, obs: 'Validar pesquisa cadastral na gerenciadora' });
  motoristas[4].gr = makeScenarioDriverGr(motoristas[4]);
  motoristas[5].gr = makeScenarioDriverGr(motoristas[5]);

  const veiculosCarga = [
    {
      id: 'seco_trk1', categoria: 'Truck', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
      subtipo: 'VW Constellation Baú Seco 8m', placa: 'SET-1001', status: 'vazia',
      localAtual: 'CD Lapa - Vaga Seca 01', docVencimento: ymdFromNow(95),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(15),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '', cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'seco_trk2', categoria: 'Truck', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
      subtipo: 'MB Atego 2426 Baú Seco Sider', placa: 'SET-1002', status: 'carregada',
      localAtual: 'CD Lapa - Doca Seca 04', docVencimento: ymdFromNow(60),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(10),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Checklist GR vencendo',
      cavaloId: null, motoristaId: null,
      carga: { identificacao: 'NF 8810 • Eletrodomésticos & Caixas', volume: '34 m³', peso: '9.800 kg', destino: 'Jundiaí - SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(3) }
    },
    {
      id: 'seco_trk3', categoria: 'Truck', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
      subtipo: 'Ford Cargo Baú Carga Seca 7,5m', placa: 'SET-1003', status: 'vazia',
      localAtual: 'Oficina Urbana - Box 01', docVencimento: ymdFromNow(75),
      manutencao: true, manutencaoDesde: isoDaysAgo(2), ultimaManutencaoEm: isoDaysAgo(38),
      solicitacaoManutencao: null,
      manutencaoAtiva: {
        id: 'mnt_seco_trk3', solicitadaEm: isoDaysAgo(3), entradaEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(1),
        esperaMs: 86400000, tipoManutencao: 'Freios / Pneumática', motivo: 'Troca de lonas e cuíca traseira',
        urgencia: 'alta', diasSemManutAntes: 38, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
        servicos: [
          { id: 'sv_s1', descricao: 'Substituir jogo de lonas traseiras', aprovado: true, aprovadoEm: isoDaysAgo(1), aprovadoPor: 'admin' },
          { id: 'sv_s2', descricao: 'Regulagem válvula freio e sangria', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      },
      historicoManutencao: [], obs: 'Aguardando lona da compras', cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'seco_fio1', categoria: 'Fiorino', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
      subtipo: 'Fiat Fiorino Furgão 1.4 Seco', placa: 'SEF-2001', status: 'vazia',
      localAtual: 'CD Lapa - Vaga Leves 02', docVencimento: ymdFromNow(120),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(20),
      solicitacaoManutencao: {
        id: 'sol_seco_fio1', dataSolicitacaoEm: isoHoursAgo(5), prazoConclusao: ymdFromNow(2),
        solicitadoPor: 'manutencao', tipoManutencao: 'Mecânica / Motor',
        motivo: 'Troca kit embreagem e filtros', urgencia: 'media', servicos: []
      },
      manutencaoAtiva: null, historicoManutencao: [], obs: '', cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'seco_fio2', categoria: 'Fiorino', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
      subtipo: 'Fiat Fiorino Endurance 1.4', placa: 'SEF-2002', status: 'em_viagem',
      localAtual: 'Em trânsito', docVencimento: ymdFromNow(145),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(7),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
      cavaloId: null, motoristaId: 'seco_m2',
      carga: { identificacao: 'NF 9042 • Encomendas Secas E-commerce', volume: '3,1 m³', peso: '540 kg', destino: 'Pinheiros / Zona Sul SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(4), saidaEm: formatNow(), saidaTimestamp: isoHoursAgo(2) }
    },
    {
      id: 'seco_fio3', categoria: 'Fiorino', tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
      subtipo: 'Fiat Fiorino Carga Seca Urbana', placa: 'SEF-2003', status: 'carregada',
      localAtual: 'CD Lapa - Doca Leves 01', docVencimento: ymdFromNow(90),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(5),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
      cavaloId: null, motoristaId: null,
      carga: { identificacao: 'NF 9055 • Papelaria & Varejo', volume: '2,8 m³', peso: '490 kg', destino: 'Osasco - SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(1) }
    }
  ];
  veiculosCarga[0].gr = makeScenarioUnitGr(veiculosCarga[0], 'veiculo', { days: 20 });
  veiculosCarga[1].gr = makeScenarioUnitGr(veiculosCarga[1], 'veiculo', { status: 'pendente', days: 0, allOk: false, obs: 'Checklist pendente antes de sair' });
  veiculosCarga[2].gr = makeScenarioUnitGr(veiculosCarga[2], 'veiculo', { days: 22 });
  veiculosCarga[3].gr = makeScenarioUnitGr(veiculosCarga[3], 'veiculo', { days: 24 });
  veiculosCarga[4].gr = makeScenarioUnitGr(veiculosCarga[4], 'veiculo', { days: 26 });
  veiculosCarga[5].gr = makeScenarioUnitGr(veiculosCarga[5], 'veiculo', { days: 19 });

  const fornecedores = [
    { id: 'seco_f1', nome: 'Lapa Auto Peças Leves', cnpj: '11.301.440/0001-12', contato: 'Henrique', telefone: '(11) 3811-2200', categoria: 'Utilitários / Fiorino', prazoPadraoDias: 1, obs: 'Peças linha Fiat/Peugeot leve' },
    { id: 'seco_f2', nome: 'Freios & Trucks SP', cnpj: '22.402.550/0001-34', contato: 'Vanessa', telefone: '(11) 3922-3300', categoria: 'Freios & Suspensão Truck', prazoPadraoDias: 2, obs: 'Lonas, tambores e válvulas' },
    { id: 'seco_f3', nome: 'Borracha & Vedação Baú', cnpj: '33.503.660/0001-56', contato: 'Paulo', telefone: '(11) 3733-4400', categoria: 'Funilaria & Baú Seco', prazoPadraoDias: 2, obs: 'Assoalho naval e vedação baú seco' }
  ];

  const compras = [
    {
      id: 'seco_c1', numero: 'OC-SECO-001', kind: 'veiculo', unitId: 'seco_trk3',
      placaLabel: 'Truck SET-1003 (Ford Cargo Baú Carga Seca 7,5m)', servicoId: 'sv_s1', servicoDesc: 'Substituir jogo de lonas traseiras',
      item: 'Jogo de Lonas Freio Traseiro + Rebites (Truck)', categoriaPeca: 'Freios & Suspensão Truck', quantidade: 2, unidade: 'Jogo',
      urgencia: 'parado', status: 'cotacao', solicitadaEm: isoDaysAgo(1), solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_s1', fornecedorId: 'seco_f2', fornecedorNome: 'Freios & Trucks SP', valorUnit: 420, frete: 35, prazoDias: 1, obs: 'Entrega amanhã 09h', escolhida: false },
        { id: 'cot_s2', fornecedorId: 'seco_f3', fornecedorNome: 'Borracha & Vedação Baú', valorUnit: 465, frete: 0, prazoDias: 2, obs: 'Retira balcão', escolhida: false }
      ],
      fornecedorId: '', fornecedorNome: '', valorAprovado: 0, aprovadaEm: null, aprovadaPor: '',
      transitoEm: null, previsaoEntrega: ymdFromNow(1), entregueEm: null, recebidoPor: '', nfNumero: '',
      obs: 'Caminhão parado no Box 01 aguardando escolha de cotação'
    },
    {
      id: 'seco_c2', numero: 'OC-SECO-002', kind: 'veiculo', unitId: 'seco_fio1',
      placaLabel: 'Fiorino SEF-2001 (Fiat Fiorino Furgão 1.4 Seco)', servicoId: '', servicoDesc: 'Solicitação preventiva',
      item: 'Kit Embreagem 1.4 + Cabo Acionamento Fiorino', categoriaPeca: 'Utilitários / Fiorino', quantidade: 1, unidade: 'Kit',
      urgencia: 'alta', status: 'solicitada', solicitadaEm: isoHoursAgo(4), solicitadoPor: 'manutencao',
      cotacoes: [], fornecedorId: '', fornecedorNome: '', valorAprovado: 0, aprovadaEm: null, aprovadaPor: '',
      transitoEm: null, previsaoEntrega: ymdFromNow(2), entregueEm: null, recebidoPor: '', nfNumero: '',
      obs: 'Fiorino em fila de oficina'
    }
  ];

  return {
    updatedAt: new Date().toISOString(),
    motoristas,
    cavalos: [],
    veiculosCarga,
    fornecedores,
    compras,
    solicitacoesEspeciais: [],
    historico: [],
    grHistorico: [],
    comprasHistorico: []
  };
}

function buildFrigorificoState() {
  const motoristas = [
    { id: 'frio_m1', nome: 'Marcelo Polar', telefone: '(11) 97111-2001', cnh: 'E', status: 'em_viagem', ultimaFolgaEm: isoDaysAgo(5), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Especialista cadeia fria -22°C' },
    { id: 'frio_m2', nome: 'Diogo Câmara', telefone: '(11) 97222-2002', cnh: 'EE', status: 'disponivel', ultimaFolgaEm: isoDaysAgo(3), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Habilitado Carreta / Bitrem Frigorífico' },
    { id: 'frio_m3', nome: 'Leandro Termo', telefone: '(11) 97333-2003', cnh: 'D', status: 'disponivel', ultimaFolgaEm: isoDaysAgo(7), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Truck e 3/4 Refrigerado' },
    { id: 'frio_m4', nome: 'Juliana FrioLeve', telefone: '(11) 97444-2004', cnh: 'B', status: 'disponivel', ultimaFolgaEm: isoDaysAgo(2), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Fiorino refrigerada p/ vacinas e perecíveis' },
    { id: 'frio_m5', nome: 'Sérgio Gelo', telefone: '(11) 97555-2005', cnh: 'E', status: 'folga', ultimaFolgaEm: isoDaysAgo(1), folgaInicioEm: isoDaysAgo(1), registrosTempo: [], compromissos: [], obs: 'Em folga programada' },
    { id: 'frio_m6', nome: 'Renato Frio', telefone: '(11) 97666-2006', cnh: 'E', status: 'ferias', ultimaFolgaEm: isoDaysAgo(15), folgaInicioEm: null, feriasInicioEm: isoDaysAgo(6), feriasFimPrevista: ymdFromNow(9), registrosTempo: [], compromissos: [], obs: 'Férias programadas 15 dias' }
  ];
  motoristas.forEach(m => { m.gr = makeScenarioDriverGr(m); });

  const cavalos = [
    {
      id: 'frio_cv1', placa: 'FRI-0101', modelo: 'Volvo FH 540 Globe', especificacao: 'Preparado',
      detalhesPreparado: 'Telemetria, Botão de Pânico, Tomada Câmara Fria', status: 'disponivel',
      docVencimento: ymdFromNow(150), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(9),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
    },
    {
      id: 'frio_cv2', placa: 'FRI-0102', modelo: 'Scania R450 Highline', especificacao: 'Convencional',
      detalhesPreparado: '', status: 'disponivel',
      docVencimento: ymdFromNow(120), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(11),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
    },
    {
      id: 'frio_cv3', placa: 'FRI-0103', modelo: 'DAF XF 530 FTS', especificacao: 'Convencional',
      detalhesPreparado: '', status: 'manutencao',
      docVencimento: ymdFromNow(85), manutencaoDesde: isoDaysAgo(2), ultimaManutencaoEm: isoDaysAgo(35),
      solicitacaoManutencao: null,
      manutencaoAtiva: {
        id: 'mnt_frio_cv3', solicitadaEm: isoDaysAgo(3), entradaEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(1),
        esperaMs: 86400000, tipoManutencao: 'Elétrica', motivo: 'Alternador auxiliar e tomada 24V termo',
        urgencia: 'alta', diasSemManutAntes: 35, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
        servicos: [{ id: 'sv_f1', descricao: 'Revisar alternador auxiliar 120A', aprovado: true, aprovadoEm: isoDaysAgo(1), aprovadoPor: 'admin' }]
      },
      historicoManutencao: [], obs: ''
    }
  ];
  cavalos.forEach(c => { c.gr = makeScenarioUnitGr(c, 'cavalo', { days: 20 }); });

  const veiculosCarga = [
    {
      id: 'frio_car1', categoria: 'Carreta', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'Randon Frigorífica -18°C 28 Paletes', placa: 'FCA-3001', status: 'vazia',
      localAtual: 'Câmara Central - Doca Fria 01', docVencimento: ymdFromNow(110),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(6),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Pré-resfriada pronta para embarque',
      cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'frio_car2', categoria: 'Carreta', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'Fachini Frigorífica -22°C Congelados', placa: 'FCA-3002', status: 'em_viagem',
      localAtual: 'Em trânsito', docVencimento: ymdFromNow(140),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(12),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Set-point -22°C monitorado',
      cavaloId: 'frio_cv2', motoristaId: 'frio_m1',
      carga: { identificacao: 'NF 7710 • Cortes Congelados Exportação (-22°C)', volume: '28 paletes', peso: '26.400 kg', destino: 'Porto de Santos - SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(5), saidaEm: formatNow(), saidaTimestamp: isoHoursAgo(3) }
    },
    {
      id: 'frio_car3', categoria: 'Carreta', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'Librelato Frigorífica SLX-e', placa: 'FCA-3003', status: 'vazia',
      localAtual: 'Oficina Refrigeração - Box Frio 01', docVencimento: ymdFromNow(70),
      manutencao: true, manutencaoDesde: isoDaysAgo(1), ultimaManutencaoEm: isoDaysAgo(32),
      solicitacaoManutencao: null,
      manutencaoAtiva: {
        id: 'mnt_frio_car3', solicitadaEm: isoDaysAgo(2), entradaEm: isoDaysAgo(1), prazoConclusao: ymdFromNow(2),
        esperaMs: 86400000, tipoManutencao: 'Refrigeração / Baú', motivo: 'Compressor Thermo King sem gelar abaixo de -10°C',
        urgencia: 'alta', diasSemManutAntes: 32, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
        servicos: [
          { id: 'sv_f2', descricao: 'Trocar compressor Thermo King + recarga R404A', aprovado: true, aprovadoEm: isoHoursAgo(12), aprovadoPor: 'admin' },
          { id: 'sv_f3', descricao: 'Trocar borracha vedação porta traseira', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
        ]
      },
      historicoManutencao: [], obs: 'Aguardando peça de refrigeração', cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'frio_trk1', categoria: 'Truck', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'VW Constellation 24.280 Frigorífico (+2°C)', placa: 'FTR-4001', status: 'carregada',
      localAtual: 'Câmara Central - Doca Fria 03', docVencimento: ymdFromNow(95),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(8),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Resfriados +2°C',
      cavaloId: null, motoristaId: null,
      carga: { identificacao: 'NF 7822 • Laticínios & Iogurtes (+2°C)', volume: '18 paletes', peso: '8.200 kg', destino: 'Campinas - SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(2) }
    },
    {
      id: 'frio_trk2', categoria: 'Truck', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'MB Atego 2426 Frigorífico (-15°C)', placa: 'FTR-4002', status: 'vazia',
      localAtual: 'Câmara Central - Vaga Fria 04', docVencimento: ymdFromNow(100),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(14),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Termostato aguardando validação GR',
      cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'frio_tqr1', categoria: '3/4', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'MB Accelo 1016 Frigorífico 5m (0°C)', placa: 'FTQ-5001', status: 'vazia',
      localAtual: 'Câmara Central - Vaga Leve Fria 02', docVencimento: ymdFromNow(130),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(11),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
      cavaloId: null, motoristaId: null, carga: null
    },
    {
      id: 'frio_fio1', categoria: 'Fiorino', tipoBau: 'Baú Frigorífico', bitremPosicao: '', bitremParId: null,
      subtipo: 'Fiat Fiorino Isolamento Térmico (+2°C/+8°C)', placa: 'FFI-6001', status: 'carregada',
      localAtual: 'Farmacêutica Express - Doca 01', docVencimento: ymdFromNow(125),
      manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(4),
      solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Controle térmico +4°C ativo',
      cavaloId: null, motoristaId: null,
      carga: { identificacao: 'NF 7905 • Imunobiológicos / Termolábeis (+4°C)', volume: '2,2 m³', peso: '320 kg', destino: 'Rede Hospitalar SP', carregadoEm: formatNow(), carregadoTimestamp: isoHoursAgo(1) }
    }
  ];
  veiculosCarga[0].gr = makeScenarioUnitGr(veiculosCarga[0], 'veiculo', { days: 25 });
  veiculosCarga[1].gr = makeScenarioUnitGr(veiculosCarga[1], 'veiculo', { days: 22 });
  veiculosCarga[2].gr = makeScenarioUnitGr(veiculosCarga[2], 'veiculo', { days: 14 });
  veiculosCarga[3].gr = makeScenarioUnitGr(veiculosCarga[3], 'veiculo', { days: 18 });
  veiculosCarga[4].gr = makeScenarioUnitGr(veiculosCarga[4], 'veiculo', { status: 'pendente', days: 0, allOk: false, obs: 'Termostato calibrando na GR antes de carregar' });
  veiculosCarga[5].gr = makeScenarioUnitGr(veiculosCarga[5], 'veiculo', { days: 21 });
  veiculosCarga[6].gr = makeScenarioUnitGr(veiculosCarga[6], 'veiculo', { days: 24 });

  const fornecedores = [
    { id: 'frio_f1', nome: 'ThermoCold Peças & Gás', cnpj: '55.120.300/0001-10', contato: 'Ricardo Refrig.', telefone: '(11) 4190-2211', categoria: 'Refrigeração / Baú', prazoPadraoDias: 1, obs: 'Compressores, válvulas e R404A' },
    { id: 'frio_f2', nome: 'VedaFrio Câmaras & Portas', cnpj: '66.230.400/0001-20', contato: 'Tatiana', telefone: '(11) 4190-5588', categoria: 'Vedação & Poliuretano', prazoPadraoDias: 2, obs: 'Perfis térmicos e cortinas de PVC' },
    { id: 'frio_f3', nome: 'TermoSensores Brasil', cnpj: '77.340.500/0001-30', contato: 'Marcos Sensor', telefone: '(19) 3240-9010', categoria: 'Instrumentação Térmica', prazoPadraoDias: 1, obs: 'Controladores digitais e sondas PT100' }
  ];

  const compras = [
    {
      id: 'frio_c1', numero: 'OC-FRIO-001', kind: 'veiculo', unitId: 'frio_car3',
      placaLabel: 'Carreta FCA-3003 (Librelato Frigorífica SLX-e)', servicoId: 'sv_f2', servicoDesc: 'Trocar compressor Thermo King + recarga R404A',
      item: 'Compressor Scroll Thermo King + Cilindro Gás R404A', categoriaPeca: 'Refrigeração / Baú', quantidade: 1, unidade: 'Kit',
      urgencia: 'parado', status: 'aprovada', solicitadaEm: isoDaysAgo(1), solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_fr1', fornecedorId: 'frio_f1', fornecedorNome: 'ThermoCold Peças & Gás', valorUnit: 4850, frete: 120, prazoDias: 1, obs: 'Garantia 12 meses', escolhida: true },
        { id: 'cot_fr2', fornecedorId: 'frio_f3', fornecedorNome: 'TermoSensores Brasil', valorUnit: 5190, frete: 0, prazoDias: 2, obs: 'Prazo 2 dias', escolhida: false }
      ],
      fornecedorId: 'frio_f1', fornecedorNome: 'ThermoCold Peças & Gás', valorAprovado: 4970, aprovadaEm: isoHoursAgo(6), aprovadaPor: 'admin',
      transitoEm: null, previsaoEntrega: ymdFromNow(1), entregueEm: null, recebidoPor: '', nfNumero: '',
      obs: 'Prioridade máxima — carreta frigorífica parada em manutenção'
    },
    {
      id: 'frio_c2', numero: 'OC-FRIO-002', kind: 'veiculo', unitId: 'frio_trk2',
      placaLabel: 'Truck FTR-4002 (MB Atego 2426 Frigorífico)', servicoId: '', servicoDesc: 'Calibração de termostato GR',
      item: 'Sonda PT100 Dupla + Termostato Digital Calibrado', categoriaPeca: 'Instrumentação Térmica', quantidade: 2, unidade: 'Unidade',
      urgencia: 'alta', status: 'transito', solicitadaEm: isoDaysAgo(2), solicitadoPor: 'manutencao',
      cotacoes: [
        { id: 'cot_fr3', fornecedorId: 'frio_f3', fornecedorNome: 'TermoSensores Brasil', valorUnit: 390, frete: 30, prazoDias: 1, obs: 'Laudo RBC incluso', escolhida: true }
      ],
      fornecedorId: 'frio_f3', fornecedorNome: 'TermoSensores Brasil', valorAprovado: 810, aprovadaEm: isoDaysAgo(1), aprovadaPor: 'admin',
      transitoEm: isoHoursAgo(8), previsaoEntrega: ymdFromNow(0), entregueEm: null, recebidoPor: '', nfNumero: 'NF-74102',
      obs: 'Acompanha certificado de calibração'
    }
  ];

  return {
    updatedAt: new Date().toISOString(),
    motoristas,
    cavalos,
    veiculosCarga,
    fornecedores,
    compras,
    solicitacoesEspeciais: [],
    historico: [],
    grHistorico: [],
    comprasHistorico: []
  };
}

function buildScenarioStateForEmpresa(empOrId) {
  const cenario = typeof empOrId === 'object' ? (empOrId?.cenario || '') : '';
  const id = typeof empOrId === 'object' ? (empOrId?.id || '') : String(empOrId || '');
  if (cenario === 'seco_urbano' || id === 'emp_2') return buildSecoTruckFiorinoState();
  if (cenario === 'frigorifico' || id === 'emp_3') return buildFrigorificoState();
  return buildMescladaState();
}

function buildDemoState() {
  return hydrateDefaultGrDemoData({
    updatedAt: new Date().toISOString(),
    motoristas: [
      {
        id: 'm1', nome: 'Carlos Mendes', telefone: '(11) 99811-2233', cnh: 'E', status: 'em_viagem',
        ultimaFolgaEm: isoDaysAgo(11),
        folgaInicioEm: null,
        registrosTempo: [
          {
            id: 'rt1', tipo: 'viagem',
            inicioEm: isoDaysAgo(10), fimEm: isoDaysAgo(6),
            veiculo: 'Carreta DEF-5678 + Cavalo XYZ-9988', carga: 'NF-9910', destino: 'Curitiba - PR',
            encerramento: 'Descarga concluída', obs: '', registradoPor: 'admin'
          },
          {
            id: 'rt2', tipo: 'folga',
            inicioEm: isoDaysAgo(13), fimEm: isoDaysAgo(11),
            encerramento: 'Retornou da folga', obs: 'Folga de escala', registradoPor: 'admin'
          }
        ],
        compromissos: [
          { id: 'cp1', data: ymdFromNow(4), descricao: 'Exame toxicológico às 09:00' },
          { id: 'cp2', data: ymdFromNow(12), descricao: 'Reciclagem curso MOPP' }
        ],
        obs: 'Preferência rota interior SP'
      },
      {
        id: 'm2', nome: 'Lucas Lima', telefone: '(11) 99722-3344', cnh: 'D', status: 'em_viagem',
        ultimaFolgaEm: isoDaysAgo(6),
        folgaInicioEm: null,
        registrosTempo: [
          {
            id: 'rt3', tipo: 'folga',
            inicioEm: isoDaysAgo(8), fimEm: isoDaysAgo(6),
            encerramento: 'Retornou da folga', obs: 'Fim de semana', registradoPor: 'operador'
          }
        ],
        compromissos: [], obs: ''
      },
      {
        id: 'm3', nome: 'Marcos Silva', telefone: '(11) 99633-4455', cnh: 'D', status: 'disponivel',
        ultimaFolgaEm: isoDaysAgo(16),
        folgaInicioEm: null,
        registrosTempo: [
          {
            id: 'rt4', tipo: 'viagem',
            inicioEm: isoDaysAgo(7), fimEm: isoDaysAgo(2),
            veiculo: 'Truck JKL-9012', carga: 'NF-8840', destino: 'Belo Horizonte - MG',
            encerramento: 'Descarga concluída', obs: '', registradoPor: 'operador'
          },
          {
            id: 'rt5', tipo: 'viagem',
            inicioEm: isoDaysAgo(14), fimEm: isoDaysAgo(9),
            veiculo: 'Truck JKL-9012', carga: 'NF-8712', destino: 'Ribeirão Preto - SP',
            encerramento: 'Descarga concluída', obs: '', registradoPor: 'admin'
          },
          {
            id: 'rt6', tipo: 'folga',
            inicioEm: isoDaysAgo(18), fimEm: isoDaysAgo(16),
            encerramento: 'Retornou da folga', obs: '', registradoPor: 'admin'
          }
        ],
        compromissos: [{ id: 'cp3', data: ymdFromNow(2), descricao: 'Renovação CNH - Poupatempo' }],
        obs: 'Priorizar folga no próximo retorno'
      },
      {
        id: 'm4', nome: 'Thiago Souza', telefone: '(11) 99544-5566', cnh: 'E', status: 'disponivel',
        ultimaFolgaEm: isoDaysAgo(3),
        folgaInicioEm: null,
        registrosTempo: [
          {
            id: 'rt7', tipo: 'folga',
            inicioEm: isoDaysAgo(5), fimEm: isoDaysAgo(3),
            encerramento: 'Retornou da folga', obs: 'Folga regular', registradoPor: 'operador'
          },
          {
            id: 'rt8', tipo: 'viagem',
            inicioEm: isoDaysAgo(11), fimEm: isoDaysAgo(7),
            veiculo: 'Carreta ABC-1234', carga: 'NF-8590', destino: 'Campinas - SP',
            encerramento: 'Voltou carregada ao pátio', obs: 'Cliente fechou recebimento', registradoPor: 'operador'
          }
        ],
        compromissos: [], obs: ''
      },
      {
        id: 'm5', nome: 'André Santos', telefone: '(11) 99455-6677', cnh: 'EE', status: 'disponivel',
        ultimaFolgaEm: isoDaysAgo(8),
        folgaInicioEm: null,
        registrosTempo: [
          {
            id: 'rt9', tipo: 'viagem',
            inicioEm: isoDaysAgo(6), fimEm: isoDaysAgo(1),
            veiculo: 'Carreta BTR-1010', carga: 'NF-9102', destino: 'Joinville - SC',
            encerramento: 'Descarga concluída', obs: '', registradoPor: 'admin'
          }
        ],
        compromissos: [{ id: 'cp4', data: ymdFromNow(10), descricao: 'Consulta médica' }],
        obs: 'Habilitado Bitrem e carga blindada'
      },
      {
        id: 'm6', nome: 'Roberto Alves', telefone: '(11) 99366-7788', cnh: 'E', status: 'folga',
        ultimaFolgaEm: isoDaysAgo(1),
        folgaInicioEm: isoDaysAgo(1),
        registrosTempo: [
          {
            id: 'rt10', tipo: 'viagem',
            inicioEm: isoDaysAgo(8), fimEm: isoDaysAgo(2),
            veiculo: 'Carreta GHI-3456', carga: 'NF-9005', destino: 'Goiânia - GO',
            encerramento: 'Descarga concluída', obs: '', registradoPor: 'admin'
          }
        ],
        compromissos: [], obs: 'Retorno amanhã 08:00'
      },
      {
        id: 'm7', nome: 'Felipe Rocha', telefone: '(11) 99211-8899', cnh: 'EE', status: 'em_viagem',
        ultimaFolgaEm: isoDaysAgo(9), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: 'Bitrem rota Sul'
      },
      {
        id: 'm8', nome: 'Diego Ferreira', telefone: '(11) 99122-4433', cnh: 'EE', status: 'disponivel',
        ultimaFolgaEm: isoDaysAgo(15), folgaInicioEm: null,
        registrosTempo: [
          {
            id: 'rt11', tipo: 'viagem',
            inicioEm: isoDaysAgo(12), fimEm: isoDaysAgo(5),
            veiculo: 'Carreta BLD-5050', carga: 'NF-8620', destino: 'Rio de Janeiro - RJ',
            encerramento: 'Descarga concluída', obs: '', registradoPor: 'admin'
          }
        ],
        compromissos: [{ id: 'cp5', data: ymdFromNow(6), descricao: 'Treinamento escolta e blindados' }],
        obs: ''
      },
      {
        id: 'm9', nome: 'Gustavo Pereira', telefone: '(11) 99033-5544', cnh: 'D', status: 'disponivel',
        ultimaFolgaEm: isoDaysAgo(4), folgaInicioEm: null, registrosTempo: [], compromissos: [], obs: ''
      },
      {
        id: 'm10', nome: 'Bruno Costa', telefone: '(11) 98944-6655', cnh: 'C', status: 'folga',
        ultimaFolgaEm: isoDaysAgo(2), folgaInicioEm: isoDaysAgo(2), registrosTempo: [], compromissos: [], obs: 'Folga semanal'
      }
    ],
    cavalos: [
      {
        id: 'cv1', placa: 'XYZ-9988', modelo: 'Volvo FH 540', especificacao: 'Preparado', detalhesPreparado: 'Câmeras 360°, Estribo, Escada', status: 'disponivel', docVencimento: ymdFromNow(45), manutencaoDesde: null,
        ultimaManutencaoEm: isoDaysAgo(52),
        solicitacaoManutencao: {
          id: 'sol_cv1', dataSolicitacaoEm: isoDaysAgo(4), prazoConclusao: ymdFromNow(3),
          tipoManutencao: 'Corretiva', motivo: 'Troca pastilha de freio', urgencia: 'alta', solicitante: 'manutencao',
          servicos: [
            { id: 'svc_cv1_1', descricao: 'Trocar pastilhas e discos dianteiros', aprovado: false, aprovadoEm: null, aprovadoPor: '' },
            { id: 'svc_cv1_2', descricao: 'Testar válvulas pneumáticas', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
          ]
        },
        manutencaoAtiva: null,
        historicoManutencao: [
          { id: 'hm_cv1_1', solicitadaEm: isoDaysAgo(54), entradaEm: isoDaysAgo(53), saidaEm: isoDaysAgo(52), prazoConclusao: ymdFromNow(-51), noPrazo: true, esperaMs: 86400000, duracaoMs: 86400000, tipoManutencao: 'Preventiva', motivo: 'Revisão 50 mil km', urgencia: 'preventiva', diasSemManutAntes: 45, tipoEntrada: 'solicitada', servicos: [{ id: 's_h1', descricao: 'Troca de óleo e filtros', aprovado: true, aprovadoEm: isoDaysAgo(52), aprovadoPor: 'admin' }], obsConclusao: 'Troca de óleo e filtros concluída', solicitadoPor: 'manutencao', entradaPor: 'admin', concluidoPor: 'admin' }
        ],
        obs: ''
      },
      {
        id: 'cv2', placa: 'KLM-4412', modelo: 'Scania R450', especificacao: 'Blindado', detalhesPreparado: '', status: 'disponivel', docVencimento: ymdFromNow(9), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(21), solicitacaoManutencao: null, manutencaoAtiva: null,
        historicoManutencao: [
          { id: 'hm_cv2_1', solicitadaEm: isoDaysAgo(24), entradaEm: isoDaysAgo(22), saidaEm: isoDaysAgo(21), prazoConclusao: ymdFromNow(-20), noPrazo: true, esperaMs: 2 * 86400000, duracaoMs: 86400000, tipoManutencao: 'Elétrica', motivo: 'Revisão elétrica alternador', urgencia: 'media', diasSemManutAntes: 32, tipoEntrada: 'solicitada', servicos: [{ id: 's_h2', descricao: 'Trocar regulador de voltagem', aprovado: true, aprovadoEm: isoDaysAgo(21), aprovadoPor: 'admin' }], obsConclusao: 'Entregue dentro do prazo', solicitadoPor: 'manutencao', entradaPor: 'lucas', concluidoPor: 'admin' }
        ],
        obs: ''
      },
      { id: 'cv3', placa: 'QWE-2231', modelo: 'DAF XF 530', especificacao: 'Convencional', detalhesPreparado: '', status: 'disponivel', docVencimento: ymdFromNow(120), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(35), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '' },
      {
        id: 'cv4', placa: 'RTY-7755', modelo: 'MB Actros 2651', especificacao: 'Convencional', detalhesPreparado: '', status: 'manutencao', docVencimento: ymdFromNow(-5), manutencaoDesde: isoDaysAgo(2),
        ultimaManutencaoEm: isoDaysAgo(48),
        solicitacaoManutencao: null,
        manutencaoAtiva: {
          id: 'mnt_cv4', solicitadaEm: isoDaysAgo(4), entradaEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(2), esperaMs: 2 * 86400000,
          tipoManutencao: 'Mecânica / Motor', motivo: 'Troca de embreagem e revisão freios', urgencia: 'alta', diasSemManutAntes: 46, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'admin',
          servicos: [
            { id: 's_cv4_1', descricao: 'Substituir kit de embreagem', aprovado: true, aprovadoEm: isoDaysAgo(1), aprovadoPor: 'admin' },
            { id: 's_cv4_2', descricao: 'Revisar cuícas e lonas de freio', aprovado: true, aprovadoEm: isoHoursAgo(8), aprovadoPor: 'admin' },
            { id: 's_cv4_3', descricao: 'Teste de rodagem e sangria', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
          ]
        },
        historicoManutencao: [],
        obs: 'Troca de embreagem e revisão freios'
      },
      { id: 'cv5', placa: 'VLV-4040', modelo: 'Volvo FH 460', especificacao: 'Blindado', detalhesPreparado: '', status: 'disponivel', docVencimento: ymdFromNow(80), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(16), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Blindagem nível III-A' },
      { id: 'cv6', placa: 'SCN-8181', modelo: 'Scania S500', especificacao: 'Preparado', detalhesPreparado: 'Telemetria, Câmeras 360°', status: 'disponivel', docVencimento: ymdFromNow(110), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(28), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '' },
      {
        id: 'cv7', placa: 'DAF-3090', modelo: 'DAF XF 480', especificacao: 'Convencional', detalhesPreparado: '', status: 'disponivel', docVencimento: ymdFromNow(22), manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(41), solicitacaoManutencao: null, manutencaoAtiva: null,
        historicoManutencao: [
          { id: 'hm_cv7_1', solicitadaEm: isoDaysAgo(46), entradaEm: isoDaysAgo(44), saidaEm: isoDaysAgo(41), prazoConclusao: ymdFromNow(-43), noPrazo: false, esperaMs: 2 * 86400000, duracaoMs: 3 * 86400000, tipoManutencao: 'Corretiva', motivo: 'Troca radiador e mangueiras', urgencia: 'alta', diasSemManutAntes: 39, tipoEntrada: 'solicitada', servicos: [{ id: 's_h3', descricao: 'Trocar radiador', aprovado: true, aprovadoEm: isoDaysAgo(41), aprovadoPor: 'admin' }], obsConclusao: 'Atraso por falta de peça', solicitadoPor: 'manutencao', entradaPor: 'admin', concluidoPor: 'admin' }
        ],
        obs: ''
      }
    ],
    veiculosCarga: [
      {
        id: 'v1', categoria: 'Carreta', subtipo: 'Baú 3 Eixos', placa: 'ABC-1234', status: 'vazia',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Pátio Central - Doca 02', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(60), manutencao: false, manutencaoDesde: null,
        ultimaManutencaoEm: isoDaysAgo(44),
        solicitacaoManutencao: {
          id: 'sol_v1', dataSolicitacaoEm: isoDaysAgo(5), prazoConclusao: ymdFromNow(4),
          tipoManutencao: 'Funilaria / Baú', motivo: 'Ajuste trava e vedação das portas', urgencia: 'media', solicitante: 'manutencao',
          servicos: [
            { id: 's_v1_1', descricao: 'Regular fechaduras traseiras', aprovado: false, aprovadoEm: null, aprovadoPor: '' },
            { id: 's_v1_2', descricao: 'Trocar borracha de vedação', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
          ]
        },
        manutencaoAtiva: null,
        historicoManutencao: [
          { id: 'hm_v1_1', solicitadaEm: isoDaysAgo(47), entradaEm: isoDaysAgo(46), saidaEm: isoDaysAgo(44), prazoConclusao: ymdFromNow(-43), noPrazo: true, esperaMs: 86400000, duracaoMs: 2 * 86400000, tipoManutencao: 'Preventiva', motivo: 'Lubrificação e eixos', urgencia: 'preventiva', diasSemManutAntes: 40, tipoEntrada: 'solicitada', servicos: [{ id: 's_h4', descricao: 'Lubrificação completa', aprovado: true, aprovadoEm: isoDaysAgo(44), aprovadoPor: 'admin' }], obsConclusao: 'Liberada sem pendências', solicitadoPor: 'manutencao', entradaPor: 'lucas', concluidoPor: 'admin' }
        ],
        obs: ''
      },
      {
        id: 'v8', categoria: 'Carreta', subtipo: 'Bitrem Traseiro', placa: 'BTR-2020', status: 'vazia',
        tipoBau: 'Baú Convencional', bitremPosicao: 'B2', bitremParId: null,
        localAtual: 'Pátio Central - Doca 03', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(75), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(19), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
      },
      {
        id: 'v9', categoria: 'Carreta', subtipo: 'Bitrem Dianteiro', placa: 'BTR-1010', status: 'vazia',
        tipoBau: 'Baú Blindado', bitremPosicao: 'B1', bitremParId: null,
        localAtual: 'Pátio Central - Doca 01', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(95), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(27), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
      },
      {
        id: 'v10', categoria: 'Carreta', subtipo: 'Baú 3 Eixos', placa: 'BLD-5050', status: 'vazia',
        tipoBau: 'Baú Blindado', bitremPosicao: '', bitremParId: null,
        localAtual: 'Filial Guarulhos - Área Segura', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(14), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(14), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: 'Trava eletrônica'
      },
      {
        id: 'v2', categoria: 'Truck', subtipo: 'Baú Sider 8m', placa: 'TRK-5520', status: 'vazia',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Filial Betim - Pátio B', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(12), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(33), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
      },
      {
        id: 'v11', categoria: 'Truck', subtipo: 'Baú Seco 8,5m', placa: 'TRK-7711', status: 'vazia',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Pátio Central - Vaga 09', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(130), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(22), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
      },
      {
        id: 'v3', categoria: '3/4', subtipo: 'Baú Seco 5,5m', placa: 'TQR-1122', status: 'vazia',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Oficina Interna - Box 01', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(90), manutencao: true, manutencaoDesde: isoDaysAgo(2),
        ultimaManutencaoEm: isoDaysAgo(63),
        solicitacaoManutencao: null,
        manutencaoAtiva: {
          id: 'mnt_v3', solicitadaEm: isoDaysAgo(5), entradaEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(-1), esperaMs: 3 * 86400000,
          tipoManutencao: 'Elétrica', motivo: 'Revisão elétrica e chicote do baú', urgencia: 'media', diasSemManutAntes: 62, tipoEntrada: 'solicitada', solicitadoPor: 'manutencao', entradaPor: 'lucas',
          servicos: [
            { id: 's_v3_1', descricao: 'Refazer chicote da lanterna traseira', aprovado: true, aprovadoEm: isoDaysAgo(1), aprovadoPor: 'admin' },
            { id: 's_v3_2', descricao: 'Trocar fusíveis e relé interno do baú', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
          ]
        },
        historicoManutencao: [],
        obs: 'Revisão elétrica'
      },
      {
        id: 'v4', categoria: 'Carreta', subtipo: 'Bitrem Dianteiro', placa: 'MNO-8899', status: 'carregada',
        tipoBau: 'Baú Blindado', bitremPosicao: 'B1', bitremParId: null,
        localAtual: 'Pátio Central - Aguardando saída', cavaloId: null, motoristaId: null,
        docVencimento: ymdFromNow(-2), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(31), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
        carga: {
          identificacao: 'NF 45990 • Eletrônicos Alto Valor',
          volume: '36 m³',
          peso: '22.000 kg',
          destino: 'CD Curitiba',
          carregadoEm: '11/11 08:15',
          carregadoTimestamp: isoHoursAgo(5)
        }
      },
      {
        id: 'v5', categoria: 'Truck', subtipo: 'Baú Refrigerado', placa: 'TRK-9041', status: 'carregada',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Doca 04 - Expedição', cavaloId: null, motoristaId: 'm3',
        docVencimento: ymdFromNow(85), manutencao: false, manutencaoDesde: null,
        ultimaManutencaoEm: isoDaysAgo(38),
        solicitacaoManutencao: {
          id: 'sol_v5', dataSolicitacaoEm: isoDaysAgo(2), prazoConclusao: ymdFromNow(3),
          tipoManutencao: 'Preventiva', motivo: 'Revisão preventiva 40 dias', urgencia: 'media', solicitante: 'manutencao',
          servicos: [
            { id: 's_v5_1', descricao: 'Revisão termostato e compressor', aprovado: false, aprovadoEm: null, aprovadoPor: '' }
          ]
        },
        manutencaoAtiva: null,
        historicoManutencao: [],
        obs: '',
        carga: {
          identificacao: 'NF 46012 • 16 Paletes Bebidas',
          volume: '24 m³',
          peso: '9.500 kg',
          destino: 'CD Sorocaba',
          carregadoEm: '11/11 09:40',
          carregadoTimestamp: isoHoursAgo(3)
        }
      },
      {
        id: 'v6', categoria: 'Carreta', subtipo: 'Baú Frigorífico', placa: 'DEF-5678', status: 'em_viagem',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Em trânsito', cavaloId: 'cv1', motoristaId: 'm1',
        docVencimento: ymdFromNow(140), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(25), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
        carga: {
          identificacao: 'NF 45201 • 28 Paletes Alimentos',
          volume: '42 m³',
          peso: '18.000 kg',
          destino: 'CD Campinas',
          carregadoEm: '11/11 06:30',
          carregadoTimestamp: isoHoursAgo(7),
          saidaEm: '11/11 07:10',
          saidaTimestamp: isoHoursAgo(6)
        }
      },
      {
        id: 'v12', categoria: 'Carreta', subtipo: 'Bitrem Dianteiro', placa: 'BTR-1500', status: 'em_viagem',
        tipoBau: 'Baú Blindado', bitremPosicao: 'B1', bitremParId: 'v13',
        localAtual: 'Em trânsito', cavaloId: 'cv5', motoristaId: 'm7',
        docVencimento: ymdFromNow(105), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(12), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
        carga: {
          identificacao: 'NF 46200 • Carga Segurada (B1+B2)',
          volume: '78 m³',
          peso: '38.000 kg',
          destino: 'CD Porto Alegre',
          carregadoEm: '12/11 05:20',
          carregadoTimestamp: isoHoursAgo(5),
          saidaEm: '12/11 06:00',
          saidaTimestamp: isoHoursAgo(4)
        }
      },
      {
        id: 'v13', categoria: 'Carreta', subtipo: 'Bitrem Traseiro', placa: 'BTR-2500', status: 'vazia',
        tipoBau: 'Baú Convencional', bitremPosicao: 'B2', bitremParId: null,
        localAtual: 'Acoplada em viagem com B1', cavaloId: null, motoristaId: null, carga: null,
        docVencimento: ymdFromNow(105), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(17), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: ''
      },
      {
        id: 'v7', categoria: '3/4', subtipo: 'Baú Seco', placa: 'TQR-8833', status: 'em_viagem',
        tipoBau: 'Baú Convencional', bitremPosicao: '', bitremParId: null,
        localAtual: 'Em trânsito', cavaloId: null, motoristaId: 'm2',
        docVencimento: ymdFromNow(30), manutencao: false, manutencaoDesde: null, ultimaManutencaoEm: isoDaysAgo(29), solicitacaoManutencao: null, manutencaoAtiva: null, historicoManutencao: [], obs: '',
        carga: {
          identificacao: 'NF 45880 • Peças Automotivas',
          volume: '14 m³',
          peso: '3.200 kg',
          destino: 'Jundiaí - Cliente Alpha',
          carregadoEm: '11/11 07:50',
          carregadoTimestamp: isoHoursAgo(5),
          saidaEm: '11/11 08:25',
          saidaTimestamp: isoHoursAgo(4)
        }
      }
    ],
    historico: [
      {
        id: 'h1',
        tipo: 'folga',
        acao: 'Colocado em Folga',
        motorista: 'Roberto Alves',
        usuario: 'lucas.operacao',
        obs: 'Retorno previsto amanhã 08:00',
        data: formatNow()
      },
      {
        id: 'h2',
        tipo: 'descarga',
        veiculo: 'Carreta ABC-1234',
        carga: 'NF 44810 • 22 Paletes',
        volume: '38 m³',
        localDescarga: 'Pátio Central - Doca 02',
        usuario: 'ana.patio',
        data: formatNow()
      }
    ]
  });
}

function normalizeState(raw) {
  if (!raw || !Array.isArray(raw.veiculosCarga)) return buildDefaultState();
  const s = clone(raw);
  s.motoristas = (s.motoristas || []).map(m => {
    const out = {
      ultimaFolgaEm: isoDaysAgo(5),
      folgaInicioEm: null,
      feriasInicioEm: null,
      feriasFimPrevista: '',
      registrosTempo: [],
      compromissos: [],
      obs: '',
      ...m
    };
    if (!Array.isArray(out.compromissos)) out.compromissos = [];
    if (!Array.isArray(out.registrosTempo)) out.registrosTempo = [];
    if (out.status === 'folga' && !out.folgaInicioEm) {
      out.folgaInicioEm = out.ultimaFolgaEm || new Date().toISOString();
    } else if (out.status !== 'folga') {
      out.folgaInicioEm = null;
    }
    if (out.status === 'ferias' && !out.feriasInicioEm) {
      out.feriasInicioEm = new Date().toISOString();
    } else if (out.status !== 'ferias') {
      out.feriasInicioEm = null;
    }
    if (!out.compromissos.length && (m.compromissoData || m.compromissoDesc)) {
      out.compromissos.push({
        id: genId('cp'),
        data: m.compromissoData || '',
        descricao: m.compromissoDesc || 'Compromisso'
      });
    }
    out.gr = normalizeDriverGr(m.gr, out);
    return out;
  });
  s.cavalos = (s.cavalos || []).map(c => {
    const out = {
      especificacao: 'Convencional',
      detalhesPreparado: (c.especificacao === 'Preparado' && c.obs) ? c.obs : '',
      motoristaId: null,
      docVencimento: '',
      manutencaoDesde: c.status === 'manutencao' ? (c.manutencaoDesde || isoHoursAgo(2)) : null,
      ultimaManutencaoEm: null,
      solicitacaoManutencao: null,
      manutencaoAtiva: null,
      historicoManutencao: [],
      obs: '',
      ...c
    };
    if (!Array.isArray(out.historicoManutencao)) out.historicoManutencao = [];
    if (out.solicitacaoManutencao) {
      out.solicitacaoManutencao = {
        prazoConclusao: '',
        tipoManutencao: out.solicitacaoManutencao.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva',
        servicos: [],
        ...out.solicitacaoManutencao,
        servicos: normalizeMaintenanceServices(out.solicitacaoManutencao.servicos)
      };
    }
    if (out.status === 'manutencao') {
      if (!out.manutencaoAtiva) {
        out.manutencaoAtiva = {
          id: genId('mnt'),
          solicitadaEm: null,
          entradaEm: out.manutencaoDesde || new Date().toISOString(),
          prazoConclusao: '',
          esperaMs: 0,
          tipoManutencao: 'Corretiva',
          motivo: out.obs || 'Manutenção em oficina',
          urgencia: 'media',
          diasSemManutAntes: out.ultimaManutencaoEm ? getDaysSince(out.ultimaManutencaoEm) : null,
          tipoEntrada: 'direta',
          servicos: [],
          solicitadoPor: '',
          entradaPor: 'Sistema'
        };
      } else {
        out.manutencaoAtiva = {
          prazoConclusao: '',
          tipoManutencao: out.manutencaoAtiva.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva',
          ...out.manutencaoAtiva,
          servicos: normalizeMaintenanceServices(out.manutencaoAtiva.servicos)
        };
      }
    } else if (out.status !== 'manutencao') {
      out.manutencaoAtiva = null;
    }
    out.historicoManutencao = out.historicoManutencao.map(h => ({
      prazoConclusao: '',
      noPrazo: null,
      tipoManutencao: h.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva',
      ...h,
      servicos: normalizeMaintenanceServices(h.servicos)
    }));
    out.gr = normalizeVehicleGr(c.gr, out, 'cavalo');
    return out;
  });
  s.veiculosCarga = (s.veiculosCarga || []).map(v => {
    const out = {
      tipoBau: 'Baú Convencional',
      bitremPosicao: '',
      bitremParId: null,
      docVencimento: '',
      manutencao: false,
      manutencaoDesde: null,
      ultimaManutencaoEm: null,
      solicitacaoManutencao: null,
      manutencaoAtiva: null,
      historicoManutencao: [],
      obs: '',
      ...v
    };
    if (!Array.isArray(out.historicoManutencao)) out.historicoManutencao = [];
    if (out.solicitacaoManutencao) {
      out.solicitacaoManutencao = {
        prazoConclusao: '',
        tipoManutencao: out.solicitacaoManutencao.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva',
        servicos: [],
        ...out.solicitacaoManutencao,
        servicos: normalizeMaintenanceServices(out.solicitacaoManutencao.servicos)
      };
    }
    if (out.status === 'vazia' && out.manutencao) {
      if (!out.manutencaoDesde) out.manutencaoDesde = isoHoursAgo(2);
      if (!out.manutencaoAtiva) {
        out.manutencaoAtiva = {
          id: genId('mnt'),
          solicitadaEm: null,
          entradaEm: out.manutencaoDesde,
          prazoConclusao: '',
          esperaMs: 0,
          tipoManutencao: 'Corretiva',
          motivo: out.obs || 'Manutenção em oficina',
          urgencia: 'media',
          diasSemManutAntes: out.ultimaManutencaoEm ? getDaysSince(out.ultimaManutencaoEm) : null,
          tipoEntrada: 'direta',
          servicos: [],
          solicitadoPor: '',
          entradaPor: 'Sistema'
        };
      } else {
        out.manutencaoAtiva = {
          prazoConclusao: '',
          tipoManutencao: out.manutencaoAtiva.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva',
          ...out.manutencaoAtiva,
          servicos: normalizeMaintenanceServices(out.manutencaoAtiva.servicos)
        };
      }
    } else {
      out.manutencaoAtiva = null;
    }
    out.historicoManutencao = out.historicoManutencao.map(h => ({
      prazoConclusao: '',
      noPrazo: null,
      tipoManutencao: h.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva',
      ...h,
      servicos: normalizeMaintenanceServices(h.servicos)
    }));
    if (out.carga && !out.carga.carregadoTimestamp) {
      out.carga.carregadoTimestamp = isoHoursAgo(2);
    }
    if (out.carga && out.status === 'em_viagem' && !out.carga.saidaTimestamp) {
      out.carga.saidaTimestamp = isoHoursAgo(1);
    }
    out.gr = normalizeVehicleGr(v.gr, out, 'veiculo');
    return out;
  });
  s.fornecedores = Array.isArray(s.fornecedores) ? s.fornecedores.map(f => ({
    id: f.id || genId('forn'),
    nome: String(f.nome || 'Fornecedor'),
    cnpj: String(f.cnpj || ''),
    contato: String(f.contato || ''),
    telefone: String(f.telefone || ''),
    categoria: String(f.categoria || 'Peças Gerais'),
    prazoPadraoDias: Math.max(0, Number(f.prazoPadraoDias) || 2),
    obs: String(f.obs || '')
  })) : [];
  s.compras = Array.isArray(s.compras) ? s.compras.map((c, idx) => ({
    id: c.id || genId('cmp'),
    numero: String(c.numero || `OC-2026-${String(idx + 1).padStart(3, '0')}`),
    kind: c.kind || 'veiculo',
    unitId: c.unitId || '',
    placaLabel: String(c.placaLabel || 'Estoque / Geral'),
    servicoId: String(c.servicoId || ''),
    servicoDesc: String(c.servicoDesc || ''),
    item: String(c.item || 'Peça / Insumo'),
    categoriaPeca: String(c.categoriaPeca || 'Peças Gerais'),
    quantidade: Math.max(1, Number(c.quantidade) || 1),
    unidade: String(c.unidade || 'Un'),
    urgencia: ['parado', 'normal', 'preventiva'].includes(c.urgencia) ? c.urgencia : 'normal',
    status: ['solicitada', 'cotacao', 'aprovada', 'transito', 'entregue', 'cancelada'].includes(c.status) ? c.status : 'solicitada',
    solicitadaEm: c.solicitadaEm || new Date().toISOString(),
    solicitadoPor: String(c.solicitadoPor || 'manutencao'),
    cotacoes: Array.isArray(c.cotacoes) ? c.cotacoes.map(q => ({
      id: q.id || genId('cot'),
      fornecedorId: String(q.fornecedorId || ''),
      fornecedorNome: String(q.fornecedorNome || 'Fornecedor'),
      valorUnit: Math.max(0, Number(q.valorUnit) || 0),
      frete: Math.max(0, Number(q.frete) || 0),
      prazoDias: Math.max(0, Number(q.prazoDias) || 1),
      obs: String(q.obs || ''),
      escolhida: Boolean(q.escolhida)
    })) : [],
    fornecedorId: String(c.fornecedorId || ''),
    fornecedorNome: String(c.fornecedorNome || ''),
    valorAprovado: Math.max(0, Number(c.valorAprovado) || 0),
    aprovadaEm: c.aprovadaEm || null,
    aprovadaPor: String(c.aprovadaPor || ''),
    transitoEm: c.transitoEm || null,
    previsaoEntrega: String(c.previsaoEntrega || ''),
    entregueEm: c.entregueEm || null,
    recebidoPor: String(c.recebidoPor || ''),
    nfNumero: String(c.nfNumero || ''),
    obs: String(c.obs || '')
  })) : [];
  s.solicitacoesEspeciais = Array.isArray(s.solicitacoesEspeciais) ? s.solicitacoesEspeciais.map((se, idx) => ({
    id: se.id || genId('se'),
    numero: String(se.numero || `SE-${String(idx + 1).padStart(3, '0')}`),
    motoristaId: String(se.motoristaId || ''),
    motoristaNome: String(se.motoristaNome || 'Motorista'),
    statusOrigem: se.statusOrigem === 'ferias' ? 'ferias' : 'folga',
    motivo: String(se.motivo || ''),
    urgencia: ['alta', 'media', 'normal'].includes(se.urgencia) ? se.urgencia : 'alta',
    veiculoId: String(se.veiculoId || ''),
    veiculoLabel: String(se.veiculoLabel || ''),
    solicitadoEm: se.solicitadoEm || new Date().toISOString(),
    solicitadoPor: String(se.solicitadoPor || 'operador'),
    solicitadoPorNome: String(se.solicitadoPorNome || se.solicitadoPor || 'Operação'),
    status: ['pendente', 'aprovada', 'recusada', 'cancelada'].includes(se.status) ? se.status : 'pendente',
    decididoEm: se.decididoEm || null,
    decididoPor: String(se.decididoPor || ''),
    decisaoObs: String(se.decisaoObs || '')
  })) : [];
  s.historico = s.historico || [];
  s.grHistorico = Array.isArray(s.grHistorico) ? s.grHistorico : [];
  s.comprasHistorico = Array.isArray(s.comprasHistorico) ? s.comprasHistorico : [];
  s.kanbanyTransitions = (s.kanbanyTransitions && typeof s.kanbanyTransitions === 'object') ? clone(s.kanbanyTransitions) : {};
  s.rastreamentoConfig = normalizeRastreamentoConfig(s.rastreamentoConfig);
  return s;
}

let state = buildDefaultState();
let currentModule = 'home';
let currentView = 'home';
let lastActiveModule = 'home';
let subpanelsExpanded = false;
let sidebarCollapsed = loadSidebarCollapsed();
let searchTerm = '';
let categoryFilter = 'todos';
let statusFilter = 'todos';
let subpanelFilter = 'todos';
let highlightedVehicleId = null;
let activeModal = null;
let driverHistoryPeriod = '30d';
let driverHistoryManualOpen = false;
let serverOnline = false;

// Utilitários
function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

const SVG_PATHS = {
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  note: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  more: '<circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/><circle cx="5" cy="12" r="1.4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  building: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/>',
  map: '<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" x2="9" y1="3" y2="18"/><line x1="15" x2="15" y1="6" y2="21"/>',
  radar: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>'
};

function icon(name, size = 13) {
  const path = SVG_PATHS[name] || '';
  return `<span class="icon-inline" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span>`;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function formatNow() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

function formatDateBR(yyyyMmDd) {
  if (!yyyyMmDd) return '';
  const parts = yyyyMmDd.split('-');
  if (parts.length !== 3) return yyyyMmDd;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatElapsed(isoString) {
  if (!isoString) return 'agora';
  const diffMs = Math.max(0, Date.now() - new Date(isoString).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)} min`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

function getDaysSince(isoString) {
  if (!isoString) return 0;
  const diffMs = Math.max(0, Date.now() - new Date(isoString).getTime());
  return Math.floor(diffMs / 86400000);
}

function getDocExpirationInfo(yyyyMmDd) {
  if (!yyyyMmDd) return { text: 'Sem doc cadastrado', pillClass: '' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const parts = yyyyMmDd.split('-').map(Number);
  const exp = new Date(parts[0], parts[1] - 1, parts[2]);
  const diffDays = Math.round((exp.getTime() - today.getTime()) / 86400000);
  const br = formatDateBR(yyyyMmDd);

  if (diffDays < 0) {
    return { text: `Doc vencido em ${br} (${Math.abs(diffDays)}d atrás)`, pillClass: 'danger' };
  }
  if (diffDays <= 15) {
    return { text: `Doc vence ${br} (em ${diffDays}d)`, pillClass: 'warn' };
  }
  return { text: `Doc vence ${br}`, pillClass: 'ok' };
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function buildDefaultPlatformState(legacyCompanyData = null) {
  return {
    dataEpoch: DATA_EPOCH,
    updatedAt: new Date().toISOString(),
    empresas: [
      {
        id: 'emp_1',
        nome: 'TransBrasil Logística (Mesclada)',
        cnpj: '12.345.678/0001-90',
        cenario: 'mesclada',
        ativa: true,
        dados: legacyCompanyData ? normalizeState(legacyCompanyData) : buildMescladaState()
      },
      {
        id: 'emp_2',
        nome: 'Expresso Seco Urbano (Baú Seco • Truck • Fiorino)',
        cnpj: '27.410.980/0001-42',
        cenario: 'seco_urbano',
        ativa: true,
        dados: buildSecoTruckFiorinoState()
      },
      {
        id: 'emp_3',
        nome: 'FrioLog Transportes (Veículos Frigoríficos)',
        cnpj: '44.890.312/0001-15',
        cenario: 'frigorifico',
        ativa: true,
        dados: buildFrigorificoState()
      }
    ],
    usuarios: [
      {
        id: 'u_admin',
        empresaId: 'emp_1',
        nome: 'Administrador',
        login: 'admin',
        senha: '123',
        perfil: 'admin_master',
        ativo: true
      },
      {
        id: 'u_lucas',
        empresaId: 'emp_1',
        nome: 'Lucas Operação',
        login: 'lucas',
        senha: '123',
        perfil: 'operador',
        ativo: true
      },
      {
        id: 'u_gestao',
        empresaId: 'emp_1',
        nome: 'Carla Gestão',
        login: 'gestor',
        senha: '123',
        perfil: 'gestao',
        ativo: true
      },
      {
        id: 'u_seco',
        empresaId: 'emp_2',
        nome: 'Gestor Expresso Seco',
        login: 'seco',
        senha: '123',
        perfil: 'admin_empresa',
        ativo: true
      },
      {
        id: 'u_frio',
        empresaId: 'emp_3',
        nome: 'Gestor FrioLog',
        login: 'frio',
        senha: '123',
        perfil: 'admin_empresa',
        ativo: true
      }
    ]
  };
}

function normalizePlatformState(raw) {
  if (!raw) return buildDefaultPlatformState();
  // Migração automática do formato antigo (empresa única) para multi-empresa
  if (Array.isArray(raw.veiculosCarga)) {
    return buildDefaultPlatformState(raw);
  }
  if (!Array.isArray(raw.empresas) || !raw.empresas.length) {
    return buildDefaultPlatformState();
  }
  const p = clone(raw);
  p.dataEpoch = typeof raw.dataEpoch === 'string' ? raw.dataEpoch : '';
  p.empresas = p.empresas.map(emp => ({
    ativa: true,
    cnpj: '',
    ...emp,
    dados: normalizeState(emp.dados)
  }));
  p.usuarios = (p.usuarios || []).map(u => ({
    ativo: true,
    perfil: 'operador',
    ...u
  }));
  return p;
}

function applyDataEpochResetIfNeeded(p) {
  if (!p || p.dataEpoch === DATA_EPOCH) return { platform: p, changed: false };
  const fresh = buildDefaultPlatformState();
  const out = clone(p);
  const byId = new Map((out.empresas || []).map(emp => [emp.id, emp]));
  fresh.empresas.forEach(defEmp => {
    byId.set(defEmp.id, defEmp);
  });
  out.empresas = Array.from(byId.values()).map(emp => ({
    ...emp,
    dados: ['emp_1', 'emp_2', 'emp_3'].includes(emp.id)
      ? buildScenarioStateForEmpresa(emp)
      : normalizeState(emp.dados)
  }));
  const userLogins = new Set((out.usuarios || []).map(u => String(u.login || '').toLowerCase()));
  fresh.usuarios.forEach(u => {
    if (!userLogins.has(String(u.login || '').toLowerCase())) {
      out.usuarios.push(u);
    }
  });
  out.dataEpoch = DATA_EPOCH;
  out.updatedAt = new Date().toISOString();
  return { platform: out, changed: true };
}

function loadPlatformState() {
  try {
    const rawPlatform = localStorage.getItem(PLATFORM_STORAGE_KEY);
    if (rawPlatform) {
      const norm = normalizePlatformState(JSON.parse(rawPlatform));
      const { platform, changed } = applyDataEpochResetIfNeeded(norm);
      if (changed) {
        localStorage.setItem(PLATFORM_STORAGE_KEY, JSON.stringify(platform));
        localStorage.removeItem(STORAGE_KEY);
      }
      return platform;
    }
    const rawLegacy = localStorage.getItem(STORAGE_KEY);
    if (rawLegacy) {
      const clean = buildDefaultPlatformState();
      localStorage.setItem(PLATFORM_STORAGE_KEY, JSON.stringify(clean));
      localStorage.removeItem(STORAGE_KEY);
      return clean;
    }
  } catch (e) {
    console.warn('Erro ao ler localStorage', e);
  }
  return buildDefaultPlatformState();
}

let platformState = loadPlatformState();

function syncActiveCompanyRef() {
  const emp = getCurrentEmpresa();
  state = emp ? emp.dados : buildDefaultState();
}

async function saveState() {
  if (isCloudActive()) {
    const empId = cloudSession.empresa.id;
    if (cloudSession.empresaRef) {
      cloudSession.empresaRef.dados = state;
    }
    try {
      localStorage.setItem(`frotacontrol_cloud_cache_${empId}`, JSON.stringify(state));
    } catch (e) {
      console.warn('Erro ao salvar cache nuvem local', e);
    }
    if (!_cloudSyncSuspend) {
      scheduleCloudSyncToSupabase();
    }
    pushFrotaStatusToKanbanyBridge();
    return;
  }

  platformState.dataEpoch = DATA_EPOCH;
  platformState.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(PLATFORM_STORAGE_KEY, JSON.stringify(platformState));
  } catch (e) {
    console.warn('Erro ao salvar localStorage', e);
  }

  if (serverOnline) {
    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(platformState)
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
    } catch (e) {
      updateSyncBadge(false);
    }
  }
  pushFrotaStatusToKanbanyBridge();
}

async function syncFromServer(isInitial = false) {
  if (isCloudActive()) {
    updateSyncBadge(Boolean(cloudSession.online));
    return;
  }
  if (window.location.protocol === 'file:') {
    updateSyncBadge(false);
    return;
  }
  try {
    const res = await fetch(API_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('API indisponível');
    const remote = await res.json();
    updateSyncBadge(true);

    if (remote && (remote.empresas || remote.veiculosCarga)) {
      if (remote.dataEpoch !== DATA_EPOCH) {
        await saveState();
        return;
      }
      if (isInitial || remote.updatedAt !== platformState.updatedAt) {
        platformState = normalizePlatformState(remote);
        localStorage.setItem(PLATFORM_STORAGE_KEY, JSON.stringify(platformState));
        syncActiveCompanyRef();
        applyAuthVisibility();
        if (!activeModal && getLoggedUser()) renderAll();
      }
    } else if (isInitial) {
      await saveState();
    }
  } catch (e) {
    updateSyncBadge(false);
  }
}

function updateSyncBadge(online) {
  serverOnline = online;
  const box = document.getElementById('sync-status');
  const text = document.getElementById('sync-text');
  if (!box || !text) return;
  if (isCloudActive()) {
    const cloudOk = cloudSession.online !== false;
    box.classList.toggle('online', cloudOk);
    text.textContent = cloudOk ? 'Nuvem Supabase (Online)' : 'Nuvem (Cache Local)';
    return;
  }
  if (online) {
    box.classList.add('online');
    text.textContent = 'Rede Online (Sync)';
  } else {
    box.classList.remove('online');
    text.textContent = 'Modo Local (Navegador)';
  }
}

// Integração FrotaControl ↔ Kanbany (Sincronização bidirecional + Travas Anti-Duplicidade)
const KANBANY_BRIDGE_LS_KEY = 'fc_kanbany_bridge_v1';
let kanbanyBridgeCache = {
  connected: false,
  updatedAt: null,
  cargasUpdatedAt: null,
  cargasFrota: [],
  conflicts: []
};
let _fcKanbanyBridgeChannel = null;
let _fcKanbanyApplying = false;

function normalizePlateKey(plate) {
  return String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizePersonKey(name) {
  const raw = String(name || '').trim();
  if (!raw || raw.toLowerCase() === 'a definir') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function getKanbanyBridgeEndpoint() {
  if (window.location.protocol === 'file:') {
    return 'http://localhost:8080/api/kanbany-bridge';
  }
  return '/api/kanbany-bridge';
}

function readLocalKanbanyBridge() {
  try {
    const raw = localStorage.getItem(KANBANY_BRIDGE_LS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function writeLocalKanbanyBridge(patch) {
  try {
    const prev = readLocalKanbanyBridge();
    const next = { ...prev, ...patch, updatedAt: new Date().toISOString() };
    localStorage.setItem(KANBANY_BRIDGE_LS_KEY, JSON.stringify(next));
    return next;
  } catch (_) {
    return null;
  }
}

function buildFrotaStatusSnapshotForKanbany() {
  if (!state || !Array.isArray(state.veiculosCarga)) return null;
  const driverLoadMap = {};
  (state.veiculosCarga || []).forEach(v => {
    if (v.motoristaId && (v.status === 'em_viagem' || v.status === 'carregada')) {
      driverLoadMap[v.motoristaId] = {
        status: v.status === 'em_viagem' ? 'em_viagem' : 'carregado',
        detalhe: `${v.categoria} ${v.placa}${v.carga?.destino ? ' → ' + v.carga.destino : ''}`,
        kanbanyCargaId: v.carga?.kanbanyCargaId || null
      };
    }
  });

  const vehicles = (state.veiculosCarga || []).map(v => ({
    id: v.id,
    placa: v.placa,
    categoria: v.categoria,
    tipoBau: v.tipoBau || '',
    status: v.status,
    manutencao: Boolean(v.manutencao),
    localAtual: v.localAtual || '',
    cavaloId: v.cavaloId || null,
    motoristaId: v.motoristaId || null,
    kanbanyCargaId: v.carga?.kanbanyCargaId || null,
    kanbanyPedido: v.carga?.kanbanyPedido || '',
    cargaResumo: v.carga ? `${v.carga.identificacao || ''}${v.carga.destino ? ' → ' + v.carga.destino : ''}` : ''
  }));

  const cavalos = (state.cavalos || []).map(c => ({
    id: c.id,
    placa: c.placa,
    modelo: c.modelo || '',
    status: getEffectiveCavaloStatus(c),
    manutencao: c.status === 'manutencao',
    motoristaId: c.motoristaId || null
  }));

  const drivers = (state.motoristas || []).map(m => {
    const eff = getEffectiveMotoristaStatus(m);
    const activeLoad = driverLoadMap[m.id];
    let st = eff;
    let detalhe = '';
    if (activeLoad) {
      st = activeLoad.status;
      detalhe = activeLoad.detalhe;
    } else if (eff === 'ferias') {
      st = 'ferias';
      detalhe = m.feriasFimPrevista ? `Retorno ${formatDateBR(m.feriasFimPrevista)}` : 'Férias';
    } else if (eff === 'folga') {
      st = 'folga';
      detalhe = 'Em Folga';
    }
    return {
      id: m.id,
      nome: m.nome,
      cnh: m.cnh || '',
      status: st,
      detalhe,
      kanbanyCargaId: activeLoad?.kanbanyCargaId || null
    };
  });

  const emp = getCurrentEmpresa();
  return {
    empresaId: emp?.id || '',
    empresaNome: emp?.nome || 'FrotaControl',
    updatedAt: new Date().toISOString(),
    vehicles,
    cavalos,
    drivers
  };
}

async function pushFrotaStatusToKanbanyBridge() {
  if (!getLoggedUser() || !state || !Array.isArray(state.veiculosCarga)) return;
  const frotaStatus = buildFrotaStatusSnapshotForKanbany();
  if (!frotaStatus) return;

  writeLocalKanbanyBridge({ frotaStatus, frotaUpdatedAt: frotaStatus.updatedAt });
  try {
    if (_fcKanbanyBridgeChannel) {
      _fcKanbanyBridgeChannel.postMessage({ type: 'frota_updated', frotaStatus });
    }
  } catch (_) {}

  if (!serverOnline && window.location.protocol !== 'file:') return;
  const url = getKanbanyBridgeEndpoint();
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2000) : null;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frotaStatus }),
      signal: ctrl ? ctrl.signal : undefined
    });
    if (timer) clearTimeout(timer);
    if (res.ok) kanbanyBridgeCache.connected = true;
  } catch (_) {}
}

function getKanbanyAllocatedDemands() {
  const activeStatuses = ['programacao', 'aguardando', 'carregando', 'liberacao', 'transito', 'ag_descarga'];
  return (kanbanyBridgeCache.cargasFrota || []).filter(c =>
    c && c.vinculo === 'FROTA' && activeStatuses.includes(c.status)
  );
}

function extractKanbanyDemandPlateKeys(c) {
  const tractorKey = normalizePlateKey(c?.placa);
  const rawTrailers = [
    c?.carreta,
    ...(Array.isArray(c?.composicoes) ? c.composicoes.map(x => x?.placa) : [])
  ];
  const trailerKeys = [];
  rawTrailers.forEach(p => {
    const k = normalizePlateKey(p);
    if (k && !trailerKeys.includes(k)) trailerKeys.push(k);
  });
  const allKeys = [...trailerKeys];
  if (tractorKey && !allKeys.includes(tractorKey)) allKeys.push(tractorKey);
  return { tractorKey, trailerKeys, allKeys };
}

function findFrotaMatchForKanbanyDemand(c) {
  const { tractorKey, trailerKeys } = extractKanbanyDemandPlateKeys(c);
  const matchedTrailers = (state.veiculosCarga || []).filter(v => trailerKeys.includes(normalizePlateKey(v.placa)));
  let matchedCargo = matchedTrailers;
  if (!matchedCargo.length && tractorKey) {
    matchedCargo = (state.veiculosCarga || []).filter(v => normalizePlateKey(v.placa) === tractorKey);
  }
  const primaryVehicle = matchedCargo.find(v => v.bitremPosicao !== 'B2') || matchedCargo[0] || null;
  const secondaryB2 = matchedCargo.find(v => v.id !== primaryVehicle?.id && v.bitremPosicao === 'B2') || null;
  const cavalo = (primaryVehicle?.categoria === 'Carreta' && tractorKey)
    ? ((state.cavalos || []).find(cv => normalizePlateKey(cv.placa) === tractorKey) || null)
    : null;
  const targetMotKey = normalizePersonKey(c?.motoristaNome);
  const motorista = targetMotKey
    ? ((state.motoristas || []).find(m => normalizePersonKey(m.nome) === targetMotKey) || null)
    : null;
  return {
    matched: Boolean(primaryVehicle),
    primaryVehicle,
    secondaryB2,
    cavalo,
    motorista
  };
}

function getKanbanyConflictsForDispatch({ vehicleId = '', cavaloId = '', motoristaId = '', bitremB2Id = '', excludeCargaId = '' } = {}) {
  const exclStr = excludeCargaId ? String(excludeCargaId) : '';
  const errors = [];
  const seen = new Set();
  const addErr = (msg) => {
    if (msg && !seen.has(msg)) {
      seen.add(msg);
      errors.push(msg);
    }
  };

  const veh = vehicleId ? getVehicleById(vehicleId) : null;
  const b2 = bitremB2Id ? getVehicleById(bitremB2Id) : null;
  const cav = cavaloId ? getCavaloById(cavaloId) : null;
  const mot = motoristaId ? getMotoristaById(motoristaId) : null;

  const vKey = veh ? normalizePlateKey(veh.placa) : '';
  const b2Key = b2 ? normalizePlateKey(b2.placa) : '';
  const cavKey = cav ? normalizePlateKey(cav.placa) : '';
  const motKey = mot ? normalizePersonKey(mot.nome) : '';

  for (const c of getKanbanyAllocatedDemands()) {
    if (exclStr && String(c.id) === exclStr) continue;
    const { allKeys } = extractKanbanyDemandPlateKeys(c);
    const cMotKey = normalizePersonKey(c.motoristaNome);
    const statusMap = {
      programacao: 'Programação',
      aguardando: 'Ag. Carregamento',
      carregando: 'Em Carregamento',
      liberacao: 'Ag. Liberação GR',
      transito: 'Em Trânsito',
      ag_descarga: 'Ag. Descarga'
    };
    const stLbl = statusMap[c.status] || c.status;

    if (vKey && allKeys.includes(vKey)) {
      addErr(`${veh.categoria} ${veh.placa} já está reservada/em operação na demanda Kanbany ${c.pedido} (${stLbl} — ${c.cliente}).`);
    }
    if (b2Key && allKeys.includes(b2Key)) {
      addErr(`Bitrem B2 ${b2.placa} já está alocado na demanda Kanbany ${c.pedido} (${stLbl} — ${c.cliente}).`);
    }
    if (cavKey && allKeys.includes(cavKey)) {
      addErr(`Cavalo ${cav.placa} já está alocado na demanda Kanbany ${c.pedido} (${stLbl} — ${c.cliente}).`);
    }
    if (motKey && cMotKey && motKey === cMotKey) {
      addErr(`Motorista ${mot.nome} já está escalado na demanda Kanbany ${c.pedido} (${stLbl} — ${c.cliente}).`);
    }
  }

  // Checagem adicional contra duplicidade interna do próprio FrotaControl
  if (veh && (veh.status === 'carregada' || veh.status === 'em_viagem') && (!exclStr || veh.carga?.kanbanyCargaId !== exclStr) && activeModal?.type !== 'iniciar_viagem') {
    addErr(`${veh.categoria} ${veh.placa} já está ${veh.status === 'em_viagem' ? 'Em Viagem' : 'Carregada'} no FrotaControl.`);
  }
  if (mot) {
    const busyVeh = (state.veiculosCarga || []).find(v => v.motoristaId === mot.id && v.id !== veh?.id && (v.status === 'carregada' || v.status === 'em_viagem'));
    if (busyVeh) {
      addErr(`Motorista ${mot.nome} já está vinculado ao veículo ${busyVeh.categoria} ${busyVeh.placa} (${busyVeh.status === 'em_viagem' ? 'Em Viagem' : 'Carregado'}).`);
    }
  }

  return { blocked: errors.length > 0, errors };
}

function getKanbanyDemandTagForPlate(plate, excludeCargaId = '') {
  const pKey = normalizePlateKey(plate);
  if (!pKey) return '';
  const exclStr = excludeCargaId ? String(excludeCargaId) : '';
  const hit = getKanbanyAllocatedDemands().find(c =>
    (!exclStr || String(c.id) !== exclStr) && extractKanbanyDemandPlateKeys(c).allKeys.includes(pKey)
  );
  return hit ? ` [Kanbany ${hit.pedido}]` : '';
}

function getKanbanyDemandTagForDriver(nome, excludeCargaId = '') {
  const nKey = normalizePersonKey(nome);
  if (!nKey) return '';
  const exclStr = excludeCargaId ? String(excludeCargaId) : '';
  const hit = getKanbanyAllocatedDemands().find(c =>
    (!exclStr || String(c.id) !== exclStr) && normalizePersonKey(c.motoristaNome) === nKey
  );
  return hit ? ` [Kanbany ${hit.pedido}]` : '';
}

function getCurrentModalConflictPayload() {
  if (!activeModal) return null;
  const { type, targetId } = activeModal;
  if (type === 'carregar' || type === 'carregar_rapido') {
    const vId = type === 'carregar' ? targetId : (document.getElementById('f-veiculo-id')?.value || '');
    return {
      vehicleId: vId,
      cavaloId: document.getElementById('f-cavalo-id')?.value || '',
      motoristaId: document.getElementById('f-motorista-id')?.value || '',
      bitremB2Id: document.getElementById('f-bitrem-b2-id')?.value || '',
      excludeCargaId: ''
    };
  }
  if (type === 'iniciar_viagem') {
    const v = getVehicleById(targetId);
    return {
      vehicleId: targetId,
      cavaloId: document.getElementById('f-cavalo-id')?.value || v?.cavaloId || '',
      motoristaId: document.getElementById('f-motorista-id')?.value || v?.motoristaId || '',
      bitremB2Id: document.getElementById('f-bitrem-b2-id')?.value || v?.bitremParId || '',
      excludeCargaId: v?.carga?.kanbanyCargaId || ''
    };
  }
  if (type === 'atrelar_cavalo') {
    return {
      vehicleId: '',
      cavaloId: document.getElementById('f-cavalo-id')?.value || '',
      motoristaId: targetId,
      bitremB2Id: '',
      excludeCargaId: ''
    };
  }
  return null;
}

function refreshModalKanbanyConflictAlert() {
  const box = document.getElementById('f-kanbany-conflict-alert');
  if (!box) return;
  const payload = getCurrentModalConflictPayload();
  if (!payload) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const check = getKanbanyConflictsForDispatch(payload);
  if (!check.blocked) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `
    <strong>Bloqueio Anti-Duplicidade (Kanbany ↔ FrotaControl):</strong>
    <ul style="margin:4px 0 0 18px; padding:0;">
      ${check.errors.map(err => `<li>${escapeHtml(err)}</li>`).join('')}
    </ul>
  `;
}

function applyKanbanyBridgeDemands(rawCargasFrota, { saveIfChanged = true } = {}) {
  if (_fcKanbanyApplying) return false;
  _fcKanbanyApplying = true;
  try {
    kanbanyBridgeCache.cargasFrota = Array.isArray(rawCargasFrota) ? rawCargasFrota : [];
    kanbanyBridgeCache.conflicts = [];
    if (!state || !Array.isArray(state.veiculosCarga)) return false;
    if (!state.kanbanyTransitions || typeof state.kanbanyTransitions !== 'object') {
      state.kanbanyTransitions = {};
    }

    const ordered = kanbanyBridgeCache.cargasFrota
      .filter(c => c && c.vinculo === 'FROTA')
      .slice()
      .sort((a, b) => (a.ordemTs || 0) - (b.ordemTs || 0));

    let changed = false;
    const nowIso = new Date().toISOString();

    for (const c of ordered) {
      const match = findFrotaMatchForKanbanyDemand(c);
      if (!match.matched || !match.primaryVehicle) continue;

      const v = match.primaryVehicle;
      const cargaId = String(c.id);
      const trans = state.kanbanyTransitions[cargaId] || null;
      const identLabel = `Kanbany ${c.pedido || '#'}${c.cliente ? ' • ' + c.cliente : ''}`;

      if (c.status === 'transito') {
        if (trans?.lastStatus === 'transito' && v.status === 'em_viagem' && v.carga?.kanbanyCargaId === cargaId) {
          continue;
        }
        const ownThisLoad = v.carga?.kanbanyCargaId && String(v.carga.kanbanyCargaId) === cargaId;
        if (v.manutencao) {
          kanbanyBridgeCache.conflicts.push(`Demanda ${c.pedido}: ${v.categoria} ${v.placa} está em Manutenção.`);
          continue;
        }
        if ((v.status === 'em_viagem' || v.status === 'carregada') && !ownThisLoad) {
          kanbanyBridgeCache.conflicts.push(`Demanda ${c.pedido}: ${v.categoria} ${v.placa} já está ${v.status === 'em_viagem' ? 'Em Viagem' : 'Carregada'} (${v.carga?.identificacao || 'outra carga'}).`);
          continue;
        }

        const chosenB2Id = (v.categoria === 'Carreta' && v.bitremPosicao === 'B1' && match.secondaryB2 && !match.secondaryB2.manutencao && (match.secondaryB2.status === 'vazia' || v.bitremParId === match.secondaryB2.id))
          ? match.secondaryB2.id
          : v.bitremParId;
        const checkVeh = { ...v, bitremParId: chosenB2Id };

        let chosenCavId = v.cavaloId || null;
        if (v.categoria === 'Carreta' && match.cavalo) {
          const cavEff = getEffectiveCavaloStatus(match.cavalo);
          const cavBusyElsewhere = (state.veiculosCarga || []).some(other => other.id !== v.id && other.cavaloId === match.cavalo.id && (other.status === 'carregada' || other.status === 'em_viagem'));
          if ((cavEff === 'disponivel' || v.cavaloId === match.cavalo.id) && !cavBusyElsewhere) {
            chosenCavId = match.cavalo.id;
          } else {
            kanbanyBridgeCache.conflicts.push(`Demanda ${c.pedido}: Cavalo ${match.cavalo.placa} indisponível (${cavEff}).`);
          }
        }

        let chosenMotId = v.motoristaId || null;
        if (match.motorista) {
          const motEff = getEffectiveMotoristaStatus(match.motorista);
          const motBusyElsewhere = (state.veiculosCarga || []).some(other => other.id !== v.id && other.motoristaId === match.motorista.id && (other.status === 'carregada' || other.status === 'em_viagem'));
          if ((motEff === 'disponivel' || v.motoristaId === match.motorista.id) && !motBusyElsewhere && canDriverOperateVehicle(match.motorista, checkVeh)) {
            chosenMotId = match.motorista.id;
          } else {
            kanbanyBridgeCache.conflicts.push(`Demanda ${c.pedido}: Motorista ${match.motorista.nome} indisponível (${motEff}) ou sem CNH compatível.`);
          }
        }

        syncCavaloAndDriverOnAssign(v, chosenCavId, chosenMotId);
        if (v.categoria === 'Carreta') {
          v.cavaloId = chosenCavId;
          if (v.bitremPosicao === 'B1') v.bitremParId = chosenB2Id || null;
        }
        v.motoristaId = chosenMotId;
        if (chosenB2Id) {
          const b2Obj = getVehicleById(chosenB2Id);
          if (b2Obj && b2Obj.status === 'vazia') {
            b2Obj.localAtual = 'Acoplada em viagem com B1';
          }
        }

        v.status = 'em_viagem';
        v.localAtual = 'Em trânsito';
        v.carga = {
          identificacao: identLabel,
          volume: c.tipoVeiculo || v.subtipo || 'Carga Kanbany',
          peso: v.carga?.peso || '',
          origem: c.origem || '',
          destino: c.destino || '',
          kanbanyCargaId: cargaId,
          kanbanyPedido: c.pedido || '',
          carregadoEm: v.carga?.carregadoEm || formatNow(),
          carregadoTimestamp: v.carga?.carregadoTimestamp || nowIso,
          saidaEm: formatNow(),
          saidaTimestamp: nowIso
        };
        ensureUnitTelemetry(v, 'veiculo', true);
        recordHistorico({
          tipo: 'saida',
          veiculo: `${v.categoria} ${v.placa}`,
          carga: v.carga.identificacao,
          volume: v.carga.volume,
          localDescarga: c.destino || '',
          obs: `Sincronizado automaticamente do Kanbany (${c.pedido} • Em Trânsito)`
        });
        state.kanbanyTransitions[cargaId] = {
          lastStatus: 'transito',
          pedido: c.pedido || '',
          vehicleId: v.id,
          unloadedAt: null,
          updatedAt: nowIso
        };
        changed = true;
        showToast(`Kanbany ${c.pedido}: ${v.placa} colocada Em Viagem!`);
      } else if (c.status === 'ag_descarga' || c.status === 'entregue') {
        if (trans?.unloadedAt && v.status === 'vazia') {
          if (trans.lastStatus !== c.status) {
            state.kanbanyTransitions[cargaId] = { ...trans, lastStatus: c.status, updatedAt: nowIso };
            changed = true;
          }
          continue;
        }
        const ownThisLoad = v.carga?.kanbanyCargaId && String(v.carga.kanbanyCargaId) === cargaId;
        if (trans?.lastStatus === c.status && v.status === 'carregada' && ownThisLoad) {
          continue;
        }

        const destinoTxt = c.destino ? ` — ${c.destino}` : '';
        const newLocal = c.status === 'ag_descarga'
          ? `Ag. Descarga${destinoTxt}`
          : `Finalizado Kanbany (Ag. Descarga)${destinoTxt}`;

        if (v.status === 'em_viagem' && (ownThisLoad || trans?.lastStatus === 'transito')) {
          closeActiveTripForVehicle(
            v,
            c.status === 'ag_descarga' ? `Ag. Descarga (Kanbany ${c.pedido})` : `Finalizado Kanbany ${c.pedido}`
          );
          v.status = 'carregada';
          v.localAtual = newLocal;
          if (!v.carga) v.carga = { identificacao: identLabel, destino: c.destino || '', carregadoEm: formatNow(), carregadoTimestamp: nowIso };
          v.carga.kanbanyCargaId = cargaId;
          v.carga.kanbanyPedido = c.pedido || '';
          v.carga.saidaEm = null;
          v.carga.saidaTimestamp = null;
          v.carga.retornoObs = 'Aguardando descarga física no FrotaControl';
          const coupledB2 = getBitremB2(v);
          if (coupledB2 && coupledB2.status === 'vazia') {
            coupledB2.localAtual = `Acoplada com B1 (${newLocal})`;
          }
          ensureUnitTelemetry(v, 'veiculo', true);
          recordHistorico({
            tipo: 'retorno_patio',
            veiculo: `${v.categoria} ${v.placa}`,
            carga: v.carga.identificacao,
            volume: v.carga.volume || '',
            localDescarga: newLocal,
            obs: `Kanbany → ${c.status === 'ag_descarga' ? 'Ag. Descarga' : 'Finalizado'} • Movida para Carregadas`
          });
          state.kanbanyTransitions[cargaId] = {
            ...(trans || {}),
            lastStatus: c.status,
            pedido: c.pedido || '',
            vehicleId: v.id,
            updatedAt: nowIso
          };
          changed = true;
          showToast(`Kanbany ${c.pedido}: ${v.placa} movida para Carregadas (Ag. Descarga).`);
        } else if (v.status === 'carregada' && ownThisLoad) {
          v.localAtual = newLocal;
          state.kanbanyTransitions[cargaId] = {
            ...(trans || {}),
            lastStatus: c.status,
            pedido: c.pedido || '',
            vehicleId: v.id,
            updatedAt: nowIso
          };
          changed = true;
        } else if (v.status === 'vazia' && !v.manutencao && !trans?.lastStatus && !trans?.unloadedAt) {
          v.status = 'carregada';
          v.localAtual = newLocal;
          v.carga = {
            identificacao: identLabel,
            volume: c.tipoVeiculo || v.subtipo || 'Carga Kanbany',
            peso: '',
            origem: c.origem || '',
            destino: c.destino || '',
            kanbanyCargaId: cargaId,
            kanbanyPedido: c.pedido || '',
            carregadoEm: formatNow(),
            carregadoTimestamp: nowIso,
            saidaEm: null,
            saidaTimestamp: null,
            retornoObs: 'Aguardando descarga física no FrotaControl'
          };
          ensureUnitTelemetry(v, 'veiculo', true);
          state.kanbanyTransitions[cargaId] = {
            lastStatus: c.status,
            pedido: c.pedido || '',
            vehicleId: v.id,
            unloadedAt: null,
            updatedAt: nowIso
          };
          changed = true;
        }
      }
    }

    if (changed && saveIfChanged) {
      saveState();
      if (!activeModal && getLoggedUser()) renderAll();
    }
    return changed;
  } finally {
    _fcKanbanyApplying = false;
  }
}

async function syncKanbanyBridge(showNotice = false) {
  if (isCloudActive() && fcSbClient) {
    try {
      const empId = cloudSession.empresa.id;
      const { data: dbCargas, error } = await fcSbClient
        .from('cargas')
        .select('id, numero_sequencial, pedido, status, cliente, origem, destino, vinculo, placa, carreta, composicoes, tipo_veiculo, tecnologia, motorista_nome, motorista_cpf, dt_carregamento, dt_descarga, obs, ordem_ts, empresa_id')
        .eq('empresa_id', empId)
        .eq('vinculo', 'FROTA')
        .order('ordem_ts', { ascending: false });
      if (error) throw error;
      const mapped = (dbCargas || []).map(cargaCloudRowToBridgeItem);
      kanbanyBridgeCache.connected = true;
      kanbanyBridgeCache.updatedAt = new Date().toISOString();
      kanbanyBridgeCache.cargasUpdatedAt = kanbanyBridgeCache.updatedAt;
      kanbanyBridgeCache.cargasFrota = mapped;
      applyKanbanyBridgeDemands(mapped, { saveIfChanged: true });
      writeLocalKanbanyBridge({
        cargasFrota: mapped,
        frotaStatus: buildFrotaStatusSnapshotForKanbany(),
        updatedAt: kanbanyBridgeCache.updatedAt
      });
      if (!activeModal && getLoggedUser() && currentView === 'painel') renderHeaderAndToolbar();
      if (showNotice) {
        showToast(`Ponte Kanbany (Supabase) sincronizada (${getKanbanyAllocatedDemands().length} demandas ativas).`);
      }
      return;
    } catch (err) {
      console.warn('Sync Kanbany Supabase:', err);
    }
  }

  const localSnap = readLocalKanbanyBridge();
  if (localSnap && Array.isArray(localSnap.cargasFrota)) {
    kanbanyBridgeCache.cargasUpdatedAt = localSnap.cargasUpdatedAt || localSnap.updatedAt || null;
    applyKanbanyBridgeDemands(localSnap.cargasFrota, { saveIfChanged: true });
  }

  const url = getKanbanyBridgeEndpoint();
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2000) : null;
    const res = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const remote = await res.json();
    kanbanyBridgeCache.connected = true;
    kanbanyBridgeCache.updatedAt = remote?.updatedAt || new Date().toISOString();
    kanbanyBridgeCache.cargasUpdatedAt = remote?.cargasUpdatedAt || null;
    if (Array.isArray(remote?.cargasFrota)) {
      writeLocalKanbanyBridge({ cargasFrota: remote.cargasFrota, cargasUpdatedAt: remote.cargasUpdatedAt });
      applyKanbanyBridgeDemands(remote.cargasFrota, { saveIfChanged: true });
    }
    await pushFrotaStatusToKanbanyBridge();
    if (!activeModal && getLoggedUser() && currentView === 'painel') renderHeaderAndToolbar();
    if (showNotice) {
      showToast(`Ponte Kanbany sincronizada (${getKanbanyAllocatedDemands().length} demandas ativas).`);
    }
  } catch (_) {
    kanbanyBridgeCache.connected = false;
    await pushFrotaStatusToKanbanyBridge();
    if (showNotice) {
      showToast('Modo local ativo para ponte Kanbany (mesmo navegador).');
    }
  }
}

function initKanbanyBridge() {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      _fcKanbanyBridgeChannel = new BroadcastChannel('fc_kanbany_bridge');
      _fcKanbanyBridgeChannel.onmessage = (ev) => {
        const msg = ev?.data;
        if (msg && msg.type === 'cargas_updated' && Array.isArray(msg.cargasFrota)) {
          applyKanbanyBridgeDemands(msg.cargasFrota, { saveIfChanged: true });
        }
      };
    }
  } catch (_) {}

  window.addEventListener('storage', (ev) => {
    if (ev.key === KANBANY_BRIDGE_LS_KEY) {
      const snap = readLocalKanbanyBridge();
      if (snap && Array.isArray(snap.cargasFrota)) {
        applyKanbanyBridgeDemands(snap.cargasFrota, { saveIfChanged: true });
      }
    }
  });

  syncKanbanyBridge(false);
}

// ============================================================
// MÓDULO DE NUVEM SUPABASE (MULTI-EMPRESA + AUTH + REALTIME)
// ============================================================
function cargaCloudRowToBridgeItem(c) {
  return {
    id: String(c.id),
    numeroSequencial: c.numero_sequencial,
    pedido: c.pedido || '',
    status: c.status || 'programacao',
    cliente: c.cliente || '',
    origem: c.origem || '',
    destino: c.destino || '',
    vinculo: c.vinculo || 'FROTA',
    placa: c.placa || '',
    carreta: c.carreta || '',
    composicoes: Array.isArray(c.composicoes) ? c.composicoes : [],
    tipoVeiculo: c.tipo_veiculo || '',
    tecnologia: c.tecnologia || '',
    motoristaNome: c.motorista_nome || '',
    motoristaCpf: c.motorista_cpf || '',
    dtCarregamento: c.dt_carregamento || '',
    dtDescarga: c.dt_descarga || '',
    obs: c.obs || '',
    ordemTs: c.ordem_ts || 0,
    empresaId: c.empresa_id || ''
  };
}

function driverToCloudRow(m, empId) {
  return {
    empresa_id: empId,
    id: String(m.id),
    nome: String(m.nome || 'Motorista'),
    cnh: String(m.cnh || 'E'),
    telefone: String(m.telefone || ''),
    status: ['disponivel', 'folga', 'ferias'].includes(m.status) ? m.status : 'disponivel',
    ultima_folga_em: m.ultimaFolgaEm || null,
    folga_inicio_em: m.folgaInicioEm || null,
    ferias_inicio_em: m.feriasInicioEm || null,
    ferias_fim_prevista: String(m.feriasFimPrevista || ''),
    registros_tempo: Array.isArray(m.registrosTempo) ? m.registrosTempo : [],
    compromissos: Array.isArray(m.compromissos) ? m.compromissos : [],
    obs: String(m.obs || ''),
    gr: m.gr && typeof m.gr === 'object' ? m.gr : {},
    updated_at: new Date().toISOString()
  };
}

function cloudRowToDriver(r) {
  return {
    id: r.id,
    nome: r.nome || 'Motorista',
    cnh: r.cnh || 'E',
    telefone: r.telefone || '',
    status: r.status || 'disponivel',
    ultimaFolgaEm: r.ultima_folga_em || null,
    folgaInicioEm: r.folga_inicio_em || null,
    feriasInicioEm: r.ferias_inicio_em || null,
    feriasFimPrevista: r.ferias_fim_prevista || '',
    registrosTempo: Array.isArray(r.registros_tempo) ? r.registros_tempo : [],
    compromissos: Array.isArray(r.compromissos) ? r.compromissos : [],
    obs: r.obs || '',
    gr: r.gr || {}
  };
}

function cavaloToCloudRow(c, empId) {
  return {
    empresa_id: empId,
    id: String(c.id),
    placa: String(c.placa || '').toUpperCase(),
    modelo: String(c.modelo || ''),
    especificacao: String(c.especificacao || 'Convencional'),
    detalhes_preparado: String(c.detalhesPreparado || ''),
    status: c.status === 'manutencao' ? 'manutencao' : 'disponivel',
    motorista_id: c.motoristaId || null,
    doc_vencimento: String(c.docVencimento || ''),
    manutencao_desde: c.manutencaoDesde || null,
    ultima_manutencao_em: c.ultimaManutencaoEm || null,
    solicitacao_manutencao: c.solicitacaoManutencao || null,
    manutencao_ativa: c.manutencaoAtiva || null,
    historico_manutencao: Array.isArray(c.historicoManutencao) ? c.historicoManutencao : [],
    obs: String(c.obs || ''),
    gr: c.gr && typeof c.gr === 'object' ? c.gr : {},
    updated_at: new Date().toISOString()
  };
}

function cloudRowToCavalo(r) {
  return {
    id: r.id,
    placa: r.placa || '',
    modelo: r.modelo || '',
    especificacao: r.especificacao || 'Convencional',
    detalhesPreparado: r.detalhes_preparado || '',
    status: r.status || 'disponivel',
    motoristaId: r.motorista_id || null,
    docVencimento: r.doc_vencimento || '',
    manutencaoDesde: r.manutencao_desde || null,
    ultimaManutencaoEm: r.ultima_manutencao_em || null,
    solicitacaoManutencao: r.solicitacao_manutencao || null,
    manutencaoAtiva: r.manutencao_ativa || null,
    historicoManutencao: Array.isArray(r.historico_manutencao) ? r.historico_manutencao : [],
    obs: r.obs || '',
    gr: r.gr || {}
  };
}

function vehicleToCloudRow(v, empId) {
  return {
    empresa_id: empId,
    id: String(v.id),
    categoria: String(v.categoria || 'Carreta'),
    tipo_bau: String(v.tipoBau || 'Baú Convencional'),
    bitrem_posicao: String(v.bitremPosicao || ''),
    bitrem_par_id: v.bitremParId || null,
    subtipo: String(v.subtipo || ''),
    placa: String(v.placa || '').toUpperCase(),
    status: ['vazia', 'carregada', 'em_viagem'].includes(v.status) ? v.status : 'vazia',
    local_atual: String(v.localAtual || ''),
    doc_vencimento: String(v.docVencimento || ''),
    manutencao: Boolean(v.manutencao),
    manutencao_desde: v.manutencaoDesde || null,
    ultima_manutencao_em: v.ultimaManutencaoEm || null,
    solicitacao_manutencao: v.solicitacaoManutencao || null,
    manutencao_ativa: v.manutencaoAtiva || null,
    historico_manutencao: Array.isArray(v.historicoManutencao) ? v.historicoManutencao : [],
    obs: String(v.obs || ''),
    cavalo_id: v.cavaloId || null,
    motorista_id: v.motoristaId || null,
    carga: v.carga || null,
    gr: v.gr && typeof v.gr === 'object' ? v.gr : {},
    kanbany_carga_id: v.carga?.kanbanyCargaId ? String(v.carga.kanbanyCargaId) : null,
    updated_at: new Date().toISOString()
  };
}

function cloudRowToVehicle(r) {
  return {
    id: r.id,
    categoria: r.categoria || 'Carreta',
    tipoBau: r.tipo_bau || 'Baú Convencional',
    bitremPosicao: r.bitrem_posicao || '',
    bitremParId: r.bitrem_par_id || null,
    subtipo: r.subtipo || '',
    placa: r.placa || '',
    status: r.status || 'vazia',
    localAtual: r.local_atual || '',
    docVencimento: r.doc_vencimento || '',
    manutencao: Boolean(r.manutencao),
    manutencaoDesde: r.manutencao_desde || null,
    ultimaManutencaoEm: r.ultima_manutencao_em || null,
    solicitacaoManutencao: r.solicitacao_manutencao || null,
    manutencaoAtiva: r.manutencao_ativa || null,
    historicoManutencao: Array.isArray(r.historico_manutencao) ? r.historico_manutencao : [],
    obs: r.obs || '',
    cavaloId: r.cavalo_id || null,
    motoristaId: r.motorista_id || null,
    carga: r.carga || null,
    gr: r.gr || {}
  };
}

function fornecedorToCloudRow(f, empId) {
  return {
    empresa_id: empId,
    id: String(f.id),
    nome: String(f.nome || 'Fornecedor'),
    cnpj: String(f.cnpj || ''),
    contato: String(f.contato || ''),
    telefone: String(f.telefone || ''),
    categoria: String(f.categoria || 'Peças Gerais'),
    prazo_padrao_dias: Math.max(0, Number(f.prazoPadraoDias) || 2),
    obs: String(f.obs || ''),
    updated_at: new Date().toISOString()
  };
}

function cloudRowToFornecedor(r) {
  return {
    id: r.id,
    nome: r.nome || 'Fornecedor',
    cnpj: r.cnpj || '',
    contato: r.contato || '',
    telefone: r.telefone || '',
    categoria: r.categoria || 'Peças Gerais',
    prazoPadraoDias: Number(r.prazo_padrao_dias ?? 2),
    obs: r.obs || ''
  };
}

function compraToCloudRow(c, empId) {
  return {
    empresa_id: empId,
    id: String(c.id),
    numero: String(c.numero || ''),
    kind: String(c.kind || 'veiculo'),
    unit_id: String(c.unitId || ''),
    placa_label: String(c.placaLabel || ''),
    servico_id: String(c.servicoId || ''),
    servico_desc: String(c.servicoDesc || ''),
    item: String(c.item || 'Peça / Insumo'),
    categoria_peca: String(c.categoriaPeca || ''),
    quantidade: Math.max(1, Number(c.quantidade) || 1),
    unidade: String(c.unidade || 'Un'),
    urgencia: String(c.urgencia || 'normal'),
    status: String(c.status || 'solicitada'),
    solicitada_em: c.solicitadaEm || null,
    solicitado_por: String(c.solicitadoPor || ''),
    cotacoes: Array.isArray(c.cotacoes) ? c.cotacoes : [],
    fornecedor_id: String(c.fornecedorId || ''),
    fornecedor_nome: String(c.fornecedorNome || ''),
    valor_aprovado: Number(c.valorAprovado || 0),
    aprovada_em: c.aprovadaEm || null,
    aprovada_por: String(c.aprovadaPor || ''),
    transito_em: c.transitoEm || null,
    previsao_entrega: String(c.previsaoEntrega || ''),
    entregue_em: c.entregueEm || null,
    recebido_por: String(c.recebidoPor || ''),
    nf_numero: String(c.nfNumero || ''),
    obs: String(c.obs || ''),
    updated_at: new Date().toISOString()
  };
}

function cloudRowToCompra(r) {
  return {
    id: r.id,
    numero: r.numero || '',
    kind: r.kind || 'veiculo',
    unitId: r.unit_id || '',
    placaLabel: r.placa_label || '',
    servicoId: r.servico_id || '',
    servicoDesc: r.servico_desc || '',
    item: r.item || '',
    categoriaPeca: r.categoria_peca || '',
    quantidade: Number(r.quantidade || 1),
    unidade: r.unidade || 'Un',
    urgencia: r.urgencia || 'normal',
    status: r.status || 'solicitada',
    solicitadaEm: r.solicitada_em || null,
    solicitadoPor: r.solicitado_por || '',
    cotacoes: Array.isArray(r.cotacoes) ? r.cotacoes : [],
    fornecedorId: r.fornecedor_id || '',
    fornecedorNome: r.fornecedor_nome || '',
    valorAprovado: Number(r.valor_aprovado || 0),
    aprovadaEm: r.aprovada_em || null,
    aprovadaPor: r.aprovada_por || '',
    transitoEm: r.transito_em || null,
    previsaoEntrega: r.previsao_entrega || '',
    entregueEm: r.entregue_em || null,
    recebidoPor: r.recebido_por || '',
    nfNumero: r.nf_numero || '',
    obs: r.obs || ''
  };
}

function seToCloudRow(se, empId) {
  return {
    empresa_id: empId,
    id: String(se.id),
    numero: String(se.numero || ''),
    motorista_id: String(se.motoristaId || ''),
    motorista_nome: String(se.motoristaNome || ''),
    status_origem: se.statusOrigem === 'ferias' ? 'ferias' : 'folga',
    motivo: String(se.motivo || ''),
    urgencia: String(se.urgencia || 'alta'),
    veiculo_id: String(se.veiculoId || ''),
    veiculo_label: String(se.veiculoLabel || ''),
    solicitado_em: se.solicitadoEm || null,
    solicitado_por: String(se.solicitadoPor || ''),
    solicitado_por_nome: String(se.solicitadoPorNome || ''),
    status: String(se.status || 'pendente'),
    decidido_em: se.decididoEm || null,
    decidido_por: String(se.decididoPor || ''),
    decisao_obs: String(se.decisaoObs || ''),
    updated_at: new Date().toISOString()
  };
}

function cloudRowToSe(r) {
  return {
    id: r.id,
    numero: r.numero || '',
    motoristaId: r.motorista_id || '',
    motoristaNome: r.motorista_nome || '',
    statusOrigem: r.status_origem || 'folga',
    motivo: r.motivo || '',
    urgencia: r.urgencia || 'alta',
    veiculoId: r.veiculo_id || '',
    veiculoLabel: r.veiculo_label || '',
    solicitadoEm: r.solicitado_em || null,
    solicitadoPor: r.solicitado_por || '',
    solicitadoPorNome: r.solicitado_por_nome || '',
    status: r.status || 'pendente',
    decididoEm: r.decidido_em || null,
    decididoPor: r.decidido_por || '',
    decisaoObs: r.decisao_obs || ''
  };
}

function buildCloudMappedUsers(perfis, empId) {
  return (perfis || []).map(p => ({
    id: p.id,
    empresaId: empId,
    nome: p.nome || 'Usuário',
    login: p.email || '',
    email: p.email || '',
    cpf: p.cpf || '',
    perfil: p.role === 'admin' ? 'admin' : (p.frota_perfil || 'operador'),
    role: p.role || 'operador',
    frotaPerfil: p.frota_perfil || 'operador',
    ativo: p.ativo !== false,
    cloud: true
  }));
}

function switchAuthTab(tab) {
  const mode = ['login', 'empresa', 'convite'].includes(tab) ? tab : 'login';
  document.getElementById('tab-auth-login')?.classList.toggle('active', mode === 'login');
  document.getElementById('tab-auth-empresa')?.classList.toggle('active', mode === 'empresa');
  document.getElementById('tab-auth-convite')?.classList.toggle('active', mode === 'convite');

  document.getElementById('login-form')?.classList.toggle('hidden', mode !== 'login');
  document.getElementById('signup-company-form')?.classList.toggle('hidden', mode !== 'empresa');
  document.getElementById('signup-invite-form')?.classList.toggle('hidden', mode !== 'convite');
  document.getElementById('fc-onboarding-box')?.classList.add('hidden');
  document.getElementById('fc-auth-tabs')?.classList.remove('hidden');
  document.getElementById('login-hint-box')?.classList.toggle('hidden', mode !== 'login');
}

function setCloudAuthFeedback(errId, okId, message = '', isError = true) {
  const errEl = document.getElementById(errId);
  const okEl = document.getElementById(okId);
  if (errEl) {
    errEl.textContent = isError && message ? message : '';
    errEl.classList.toggle('hidden', !(isError && message));
  }
  if (okEl) {
    okEl.textContent = !isError && message ? message : '';
    okEl.classList.toggle('hidden', !(!isError && message));
  }
}

function showCloudOnboardingScreen(authUser) {
  const loginScreen = document.getElementById('login-screen');
  const appShell = document.getElementById('app-shell');
  loginScreen?.classList.remove('hidden');
  appShell?.classList.add('hidden');

  document.getElementById('fc-auth-tabs')?.classList.add('hidden');
  document.getElementById('login-form')?.classList.add('hidden');
  document.getElementById('signup-company-form')?.classList.add('hidden');
  document.getElementById('signup-invite-form')?.classList.add('hidden');
  document.getElementById('login-hint-box')?.classList.add('hidden');
  document.getElementById('fc-onboarding-box')?.classList.remove('hidden');
  const msgEl = document.getElementById('fc-onboarding-msg');
  if (msgEl) {
    msgEl.innerHTML = `Conta <strong>${escapeHtml(authUser?.email || '')}</strong> autenticada! Crie sua empresa ou informe o código de convite da sua equipe.`;
  }
}

async function fetchCloudProfileAndCompany(authUser) {
  if (!fcSbClient || !authUser) return null;
  const { data: perfil, error: errPerf } = await fcSbClient
    .from('perfis')
    .select('id, empresa_id, nome, cpf, email, role, frota_perfil, foto_url, ativo')
    .eq('id', authUser.id)
    .maybeSingle();
  if (errPerf) return { error: errPerf };
  if (!perfil || perfil.ativo === false) return { perfil: null };

  const { data: emp, error: errEmp } = await fcSbClient
    .from('empresas')
    .select('id, nome, cnpj, codigo_convite, plano, status_assinatura, limite_usuarios, limite_cards, trial_ate, pago_ate, ativo')
    .eq('id', perfil.empresa_id)
    .maybeSingle();
  if (errEmp || !emp) return { error: errEmp || new Error('Empresa não encontrada') };
  return { perfil, emp };
}

async function initializeCloudSession(authUser) {
  if (!fcSbClient || !authUser) return false;
  const res = await fetchCloudProfileAndCompany(authUser);
  if (res?.error) {
    const msg = String(res.error.message || '');
    setCloudAuthFeedback('login-error', 'login-success',
      msg.includes('frota_') || msg.includes('perfis')
        ? 'Banco Supabase conectado, mas execute o script frota_supabase_setup.sql no SQL Editor.'
        : `Erro ao conectar no Supabase: ${msg}`,
      true
    );
    return false;
  }
  if (!res?.perfil) {
    cloudSession = { authUser, empresa: null, perfil: null, online: true };
    showCloudOnboardingScreen(authUser);
    return false;
  }

  cloudSession = {
    authUser,
    empresa: res.emp,
    perfil: res.perfil,
    membros: [],
    convites: [],
    loadedIds: {
      motoristas: new Set(),
      cavalos: new Set(),
      veiculos: new Set(),
      fornecedores: new Set(),
      compras: new Set(),
      se: new Set(),
      historico: new Set()
    },
    realtimeChannel: null,
    online: true
  };

  await loadCloudCompanyData({ quiet: true });
  subscribeCloudRealtime(res.emp.id);

  currentModule = 'home';
  currentView = 'home';
  lastActiveModule = 'home';
  subpanelsExpanded = false;
  subpanelFilter = 'todos';
  searchTerm = '';
  applyAuthVisibility();
  updateSyncBadge(true);
  renderAll();
  return true;
}

async function loadCloudCompanyData({ quiet = false } = {}) {
  if (!isCloudActive() || !fcSbClient) return false;
  const empId = cloudSession.empresa.id;

  try {
    const isCompanyAdmin = cloudSession.perfil.role === 'admin';
    const [
      empRes, perfRes, convRes,
      motRes, cavRes, vehRes, fornRes, cmpRes, seRes, histRes, cfgRes, cargasRes
    ] = await Promise.all([
      fcSbClient.from('empresas').select('id, nome, cnpj, codigo_convite, plano, status_assinatura, limite_usuarios, limite_cards, trial_ate, pago_ate, ativo').eq('id', empId).maybeSingle(),
      fcSbClient.from('perfis').select('id, empresa_id, nome, cpf, email, role, frota_perfil, ativo').eq('empresa_id', empId).order('created_at', { ascending: true }),
      isCompanyAdmin
        ? fcSbClient.from('convites').select('id, email, nome, cpf, role, frota_perfil, usado, created_at').eq('empresa_id', empId).eq('usado', false).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      fcSbClient.from('frota_motoristas').select('*').eq('empresa_id', empId),
      fcSbClient.from('frota_cavalos').select('*').eq('empresa_id', empId),
      fcSbClient.from('frota_veiculos_carga').select('*').eq('empresa_id', empId),
      fcSbClient.from('frota_fornecedores').select('*').eq('empresa_id', empId),
      fcSbClient.from('frota_compras').select('*').eq('empresa_id', empId),
      fcSbClient.from('frota_solicitacoes_especiais').select('*').eq('empresa_id', empId),
      fcSbClient.from('frota_historico').select('*').eq('empresa_id', empId).order('created_at', { ascending: false }).limit(250),
      fcSbClient.from('frota_config').select('*').eq('empresa_id', empId).maybeSingle(),
      fcSbClient.from('cargas').select('id, numero_sequencial, pedido, status, cliente, origem, destino, vinculo, placa, carreta, composicoes, tipo_veiculo, tecnologia, motorista_nome, motorista_cpf, dt_carregamento, dt_descarga, obs, ordem_ts, empresa_id').eq('empresa_id', empId).eq('vinculo', 'FROTA').order('ordem_ts', { ascending: false })
    ]);

    const firstErr = [motRes, cavRes, vehRes, fornRes, cmpRes, seRes, histRes].find(r => r && r.error)?.error;
    if (firstErr) throw firstErr;

    if (empRes.data) cloudSession.empresa = empRes.data;
    if (Array.isArray(perfRes.data)) {
      cloudSession.membros = perfRes.data;
      const selfPerf = perfRes.data.find(p => p.id === cloudSession.authUser.id);
      if (selfPerf) cloudSession.perfil = selfPerf;
    }
    if (Array.isArray(convRes.data)) {
      cloudSession.convites = convRes.data;
    }

    const motoristas = (motRes.data || []).map(cloudRowToDriver);
    const cavalos = (cavRes.data || []).map(cloudRowToCavalo);
    const veiculosCarga = (vehRes.data || []).map(cloudRowToVehicle);
    const fornecedores = (fornRes.data || []).map(cloudRowToFornecedor);
    const compras = (cmpRes.data || []).map(cloudRowToCompra);
    const solicitacoesEspeciais = (seRes.data || []).map(cloudRowToSe);

    const histRows = histRes.data || [];
    const historico = histRows.filter(h => h.tipo_registro === 'operacional').map(h => h.payload);
    const grHistorico = histRows.filter(h => h.tipo_registro === 'gr').map(h => h.payload);
    const comprasHistorico = histRows.filter(h => h.tipo_registro === 'compras').map(h => h.payload);

    const cfgRow = cfgRes.data || null;
    const loadedState = normalizeState({
      updatedAt: new Date().toISOString(),
      motoristas,
      cavalos,
      veiculosCarga,
      fornecedores,
      compras,
      solicitacoesEspeciais,
      historico,
      grHistorico,
      comprasHistorico,
      kanbanyTransitions: cfgRow?.kanbany_transitions || {},
      rastreamentoConfig: cfgRow?.rastreamento_config || undefined
    });

    cloudSession.loadedIds = {
      motoristas: new Set(motoristas.map(x => String(x.id))),
      cavalos: new Set(cavalos.map(x => String(x.id))),
      veiculos: new Set(veiculosCarga.map(x => String(x.id))),
      fornecedores: new Set(fornecedores.map(x => String(x.id))),
      compras: new Set(compras.map(x => String(x.id))),
      se: new Set(solicitacoesEspeciais.map(x => String(x.id))),
      historico: new Set(histRows.map(x => String(x.id)))
    };

    const empObj = {
      id: cloudSession.empresa.id,
      nome: cloudSession.empresa.nome,
      cnpj: cloudSession.empresa.cnpj || '',
      codigo_convite: cloudSession.empresa.codigo_convite || '',
      plano: cloudSession.empresa.plano || 'trial',
      status_assinatura: cloudSession.empresa.status_assinatura || 'trial',
      ativa: cloudSession.empresa.ativo !== false,
      dados: loadedState,
      cloud: true
    };
    cloudSession.empresaRef = empObj;
    cloudSession.online = true;

    _cloudSyncSuspend = true;
    try {
      platformState = {
        dataEpoch: DATA_EPOCH,
        updatedAt: new Date().toISOString(),
        empresas: [empObj],
        usuarios: buildCloudMappedUsers(cloudSession.membros, empId)
      };
      syncActiveCompanyRef();

      if (Array.isArray(cargasRes.data)) {
        const mappedCargas = cargasRes.data.map(cargaCloudRowToBridgeItem);
        kanbanyBridgeCache.connected = true;
        kanbanyBridgeCache.cargasFrota = mappedCargas;
        applyKanbanyBridgeDemands(mappedCargas, { saveIfChanged: false });
      }
      localStorage.setItem(`frotacontrol_cloud_cache_${empId}`, JSON.stringify(state));
    } finally {
      _cloudSyncSuspend = false;
    }

    updateSyncBadge(true);
    if (!activeModal && getLoggedUser()) renderAll();
    if (!quiet) showToast('Dados sincronizados com o Supabase!');
    return true;
  } catch (err) {
    cloudSession.online = false;
    updateSyncBadge(false);
    console.warn('Erro ao carregar dados do Supabase:', err);
    if (!quiet) showToast(`Falha na nuvem: ${err.message || err}`);
    return false;
  }
}

function scheduleCloudSyncToSupabase() {
  clearTimeout(_cloudSyncTimer);
  _cloudSyncTimer = setTimeout(() => {
    syncCloudChangesToSupabase();
  }, 160);
}

async function syncCloudTableDiff(tableName, rows, loadedSet, empId, clearAll = false) {
  const currentIds = new Set(rows.map(r => String(r.id)));
  if (rows.length > 0) {
    const { error } = await fcSbClient.from(tableName).upsert(rows, { onConflict: 'empresa_id,id' });
    if (error) throw error;
  }
  if (clearAll && currentIds.size === 0) {
    const { error } = await fcSbClient.from(tableName).delete().eq('empresa_id', empId);
    if (error) throw error;
  } else {
    const toDelete = Array.from(loadedSet || []).filter(id => !currentIds.has(id));
    if (toDelete.length > 0) {
      const { error } = await fcSbClient.from(tableName).delete().eq('empresa_id', empId).in('id', toDelete);
      if (error) throw error;
    }
  }
  return currentIds;
}

async function syncCloudChangesToSupabase({ clearAll = false } = {}) {
  if (!isCloudActive() || !fcSbClient) return;
  if (_cloudSyncInProgress) {
    _cloudSyncQueued = true;
    return;
  }
  _cloudSyncInProgress = true;
  const empId = cloudSession.empresa.id;

  try {
    const motRows = (state.motoristas || []).map(m => driverToCloudRow(m, empId));
    const cavRows = (state.cavalos || []).map(c => cavaloToCloudRow(c, empId));
    const vehRows = (state.veiculosCarga || []).map(v => vehicleToCloudRow(v, empId));
    const fornRows = (state.fornecedores || []).map(f => fornecedorToCloudRow(f, empId));
    const cmpRows = (state.compras || []).map(c => compraToCloudRow(c, empId));
    const seRows = (state.solicitacoesEspeciais || []).map(se => seToCloudRow(se, empId));

    const allHist = [];
    const seenHist = new Set();
    const pushHist = (arr, tipo) => {
      (arr || []).slice(0, 80).forEach(h => {
        if (!h?.id) return;
        const hId = `${tipo}_${h.id}`;
        if (seenHist.has(hId)) return;
        seenHist.add(hId);
        allHist.push({
          empresa_id: empId,
          id: hId,
          tipo_registro: tipo,
          payload: h
        });
      });
    };
    pushHist(state.historico, 'operacional');
    pushHist(state.grHistorico, 'gr');
    pushHist(state.comprasHistorico, 'compras');

    cloudSession.loadedIds.motoristas = await syncCloudTableDiff('frota_motoristas', motRows, cloudSession.loadedIds.motoristas, empId, clearAll);
    cloudSession.loadedIds.cavalos = await syncCloudTableDiff('frota_cavalos', cavRows, cloudSession.loadedIds.cavalos, empId, clearAll);
    cloudSession.loadedIds.veiculos = await syncCloudTableDiff('frota_veiculos_carga', vehRows, cloudSession.loadedIds.veiculos, empId, clearAll);
    cloudSession.loadedIds.fornecedores = await syncCloudTableDiff('frota_fornecedores', fornRows, cloudSession.loadedIds.fornecedores, empId, clearAll);
    cloudSession.loadedIds.compras = await syncCloudTableDiff('frota_compras', cmpRows, cloudSession.loadedIds.compras, empId, clearAll);
    cloudSession.loadedIds.se = await syncCloudTableDiff('frota_solicitacoes_especiais', seRows, cloudSession.loadedIds.se, empId, clearAll);

    if (clearAll) {
      await fcSbClient.from('frota_historico').delete().eq('empresa_id', empId);
      cloudSession.loadedIds.historico = new Set();
    } else if (allHist.length > 0) {
      const newHist = allHist.filter(h => !cloudSession.loadedIds.historico.has(h.id));
      if (newHist.length > 0) {
        const { error } = await fcSbClient.from('frota_historico').upsert(newHist, { onConflict: 'empresa_id,id' });
        if (error) throw error;
        newHist.forEach(h => cloudSession.loadedIds.historico.add(h.id));
      }
    }

    const { error: errCfg } = await fcSbClient.from('frota_config').upsert({
      empresa_id: empId,
      rastreamento_config: state.rastreamentoConfig || {},
      kanbany_transitions: state.kanbanyTransitions || {},
      updated_at: new Date().toISOString()
    }, { onConflict: 'empresa_id' });
    if (errCfg) throw errCfg;

    cloudSession.online = true;
    updateSyncBadge(true);
  } catch (err) {
    cloudSession.online = false;
    updateSyncBadge(false);
    const msg = String(err?.message || err || '');
    console.warn('Erro ao sincronizar com Supabase:', msg);
    if (msg.includes('Bloqueio')) {
      alert(msg);
      await loadCloudCompanyData({ quiet: true });
    } else {
      showToast(`Erro ao gravar na nuvem: ${msg}`);
    }
  } finally {
    _cloudSyncInProgress = false;
    if (_cloudSyncQueued) {
      _cloudSyncQueued = false;
      scheduleCloudSyncToSupabase();
    }
  }
}

let _cloudRealtimeReloadTimer = null;
function unsubscribeCloudRealtime() {
  if (cloudSession?.realtimeChannel && fcSbClient) {
    try { fcSbClient.removeChannel(cloudSession.realtimeChannel); } catch (_) {}
    cloudSession.realtimeChannel = null;
  }
}

function subscribeCloudRealtime(empId) {
  if (!fcSbClient || !empId || !cloudSession) return;
  unsubscribeCloudRealtime();

  const onDbChange = () => {
    if (_cloudSyncInProgress) return;
    clearTimeout(_cloudRealtimeReloadTimer);
    _cloudRealtimeReloadTimer = setTimeout(() => {
      if (isCloudActive() && !_cloudSyncInProgress) {
        loadCloudCompanyData({ quiet: true });
      }
    }, 300);
  };

  const tables = [
    'frota_veiculos_carga',
    'frota_motoristas',
    'frota_cavalos',
    'frota_compras',
    'frota_solicitacoes_especiais',
    'frota_fornecedores',
    'frota_config',
    'cargas'
  ];

  let ch = fcSbClient.channel(`fc-empresa-${empId}`);
  tables.forEach(tbl => {
    ch = ch.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: tbl, filter: `empresa_id=eq.${empId}` },
      onDbChange
    );
  });
  cloudSession.realtimeChannel = ch.subscribe();
}

async function handleCloudCompanySignup(e) {
  e.preventDefault();
  if (!fcSbClient) {
    setCloudAuthFeedback('reg-error', 'reg-success', 'Cliente Supabase não carregado. Verifique sua internet.', true);
    return;
  }
  const empNome = document.getElementById('fc-reg-emp-nome')?.value.trim() || '';
  const empCnpj = document.getElementById('fc-reg-emp-cnpj')?.value.trim() || '';
  const userNome = document.getElementById('fc-reg-user-nome')?.value.trim() || '';
  const email = document.getElementById('fc-reg-email')?.value.trim() || '';
  const senha = document.getElementById('fc-reg-pass')?.value || '';

  if (!empNome || !userNome || !email || senha.length < 6) {
    setCloudAuthFeedback('reg-error', 'reg-success', 'Preencha todos os campos obrigatórios (senha mínima de 6 caracteres).', true);
    return;
  }

  const btn = document.getElementById('btn-auth-empresa');
  if (btn) { btn.disabled = true; btn.textContent = 'Criando empresa...'; }
  setCloudAuthFeedback('reg-error', 'reg-success', '', true);

  try {
    const { data, error } = await fcSbClient.auth.signUp({
      email,
      password: senha,
      options: {
        data: {
          signup_mode: 'nova_empresa',
          nome: userNome,
          empresa_nome: empNome,
          empresa_cnpj: empCnpj
        }
      }
    });
    if (error) {
      setCloudAuthFeedback('reg-error', 'reg-success', error.message, true);
      return;
    }
    if (data?.session?.user) {
      await initializeCloudSession(data.session.user);
      showToast(`Empresa "${empNome}" criada e conectada!`);
    } else {
      setCloudAuthFeedback('reg-error', 'reg-success', 'Empresa criada! Confirme o e-mail enviado para você e faça login.', false);
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Criar Empresa na Nuvem'; }
  }
}

async function handleCloudInviteSignup(e) {
  e.preventDefault();
  if (!fcSbClient) {
    setCloudAuthFeedback('inv-error', 'inv-success', 'Cliente Supabase indisponível.', true);
    return;
  }
  const codigo = (document.getElementById('fc-inv-codigo')?.value || '').trim().toUpperCase();
  const cpf = document.getElementById('fc-inv-cpf')?.value.trim() || '';
  const nome = document.getElementById('fc-inv-nome')?.value.trim() || '';
  const email = document.getElementById('fc-inv-email')?.value.trim() || '';
  const senha = document.getElementById('fc-inv-pass')?.value || '';

  if (!codigo || !nome || !email || senha.length < 6) {
    setCloudAuthFeedback('inv-error', 'inv-success', 'Preencha código, nome, e-mail e senha (mínimo 6 caracteres).', true);
    return;
  }

  const btn = document.getElementById('btn-auth-convite');
  if (btn) { btn.disabled = true; btn.textContent = 'Validando convite...'; }
  setCloudAuthFeedback('inv-error', 'inv-success', '', true);

  try {
    const { data, error } = await fcSbClient.auth.signUp({
      email,
      password: senha,
      options: {
        data: {
          signup_mode: 'convite',
          codigo_convite: codigo,
          nome,
          cpf
        }
      }
    });
    if (error) {
      setCloudAuthFeedback('inv-error', 'inv-success', error.message.includes('Código') ? 'Código de convite inválido ou empresa inativa.' : error.message, true);
      return;
    }
    if (data?.session?.user) {
      await initializeCloudSession(data.session.user);
      showToast('Bem-vindo à equipe!');
    } else {
      setCloudAuthFeedback('inv-error', 'inv-success', 'Cadastro criado! Confirme seu e-mail para entrar na equipe.', false);
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Entrar com Convite'; }
  }
}

async function handleCloudOnboardingEmpresa() {
  if (!fcSbClient || !cloudSession?.authUser) return;
  const nomeEmp = (document.getElementById('fc-onb-emp-nome')?.value || '').trim();
  if (!nomeEmp) { showToast('Informe o nome da transportadora.'); return; }
  const { error } = await fcSbClient.rpc('criar_empresa_inicial', {
    p_empresa_nome: nomeEmp,
    p_cnpj: '',
    p_user_nome: cloudSession.authUser.user_metadata?.nome || cloudSession.authUser.email.split('@')[0]
  });
  if (error) { alert(error.message); return; }
  await initializeCloudSession(cloudSession.authUser);
  showToast('Empresa vinculada com sucesso!');
}

async function handleCloudOnboardingConvite() {
  if (!fcSbClient || !cloudSession?.authUser) return;
  const codigo = (document.getElementById('fc-onb-codigo')?.value || '').trim().toUpperCase();
  if (!codigo) { showToast('Informe o código de convite.'); return; }
  const { error } = await fcSbClient.rpc('aceitar_convite_empresa', {
    p_codigo_convite: codigo,
    p_user_nome: cloudSession.authUser.user_metadata?.nome || cloudSession.authUser.email.split('@')[0],
    p_cpf: ''
  });
  if (error) { alert(error.message); return; }
  await initializeCloudSession(cloudSession.authUser);
  showToast('Equipe vinculada com sucesso!');
}

function copyCloudInviteCode() {
  const code = cloudSession?.empresa?.codigo_convite || '';
  if (!code) return;
  navigator.clipboard?.writeText(code).catch(() => {});
  showToast(`Código ${code} copiado!`);
}

function copyCloudInviteLink() {
  const code = cloudSession?.empresa?.codigo_convite || '';
  if (!code) return;
  const baseUrl = window.location.origin + window.location.pathname;
  const link = `${baseUrl}?convite=${encodeURIComponent(code)}`;
  navigator.clipboard?.writeText(link).catch(() => {});
  showToast('Link de convite copiado!');
}

async function regenerateCloudInviteCode() {
  if (!isCloudActive() || !fcSbClient) return;
  const { data, error } = await fcSbClient.rpc('regenerar_codigo_convite');
  if (error) { alert(error.message); return; }
  if (data) {
    cloudSession.empresa.codigo_convite = data;
    if (cloudSession.empresaRef) cloudSession.empresaRef.codigo_convite = data;
    renderAll();
    showToast(`Novo código de convite: ${data}`);
  }
}

async function revokeCloudInvite(inviteId) {
  if (!isCloudActive() || !fcSbClient) return;
  const { error } = await fcSbClient.from('convites').delete().eq('id', inviteId);
  if (error) { alert(error.message); return; }
  cloudSession.convites = (cloudSession.convites || []).filter(c => String(c.id) !== String(inviteId));
  renderAll();
  showToast('Convite removido.');
}

let _fcAuthInitialized = false;
async function initSupabaseAuthOnBoot() {
  if (_fcAuthInitialized) return;
  _fcAuthInitialized = true;

  try {
    const params = new URLSearchParams(window.location.search);
    const convParam = params.get('convite');
    const modoParam = params.get('modo');
    if (convParam) {
      const cleanCode = convParam.trim().toUpperCase();
      const invInput = document.getElementById('fc-inv-codigo');
      const onbInput = document.getElementById('fc-onb-codigo');
      if (invInput) invInput.value = cleanCode;
      if (onbInput) onbInput.value = cleanCode;
      switchAuthTab('convite');
    } else if (modoParam === 'empresa' || modoParam === 'convite') {
      switchAuthTab(modoParam);
    }
  } catch (_) {}

  if (!fcSbClient) return;

  fcSbClient.auth.onAuthStateChange(async (event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session?.user) {
      await initializeCloudSession(session.user);
      openModal('alterar_senha');
      showToast('Defina sua nova senha nas Configurações.');
    } else if (event === 'SIGNED_OUT' && isCloudActive()) {
      unsubscribeCloudRealtime();
      cloudSession = null;
      platformState = loadPlatformState();
      syncActiveCompanyRef();
      applyAuthVisibility();
      switchAuthTab('login');
    }
  });

  try {
    const { data, error } = await fcSbClient.auth.getSession();
    if (!error && data?.session?.user) {
      await initializeCloudSession(data.session.user);
    }
  } catch (err) {
    console.warn('Sessão Supabase não inicializada:', err);
  }
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const rawLogin = document.getElementById('login-user').value.trim();
  const loginInput = rawLogin.toLowerCase();
  const passInput = document.getElementById('login-pass').value;
  const errEl = document.getElementById('login-error');
  setCloudAuthFeedback('login-error', 'login-success', '', true);

  // Se for e-mail, autentica no Supabase Auth (modo Nuvem Multi-Empresa)
  if (loginInput.includes('@')) {
    if (!fcSbClient) {
      errEl.textContent = 'Cliente Supabase indisponível. Verifique sua conexão ou entre com usuário de teste local.';
      errEl.classList.remove('hidden');
      return;
    }
    const btn = document.getElementById('btn-auth-login');
    if (btn) { btn.disabled = true; btn.textContent = 'Conectando...'; }
    try {
      const { data, error } = await fcSbClient.auth.signInWithPassword({ email: rawLogin, password: passInput });
      if (error) {
        const msg = error.message.includes('Invalid login')
          ? 'E-mail ou senha incorretos.'
          : (error.message.includes('Email not confirmed')
            ? 'Confirme seu e-mail pelo link enviado antes de entrar.'
            : error.message);
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
        return;
      }
      if (data?.user) {
        const ok = await initializeCloudSession(data.user);
        if (ok) {
          showToast(`Bem-vindo(a), ${cloudSession.perfil?.nome || rawLogin}! (${cloudSession.empresa?.nome || 'Nuvem'})`);
        }
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Entrar na Empresa'; }
    }
    return;
  }

  // Caso contrário, usa login de demonstração local (admin / lucas / gestor / etc.)
  if (isCloudActive()) {
    unsubscribeCloudRealtime();
    cloudSession = null;
    platformState = loadPlatformState();
  }

  const user = platformState.usuarios.find(u => u.login.toLowerCase() === loginInput && u.senha === passInput);
  if (!user) {
    errEl.textContent = 'Login ou senha inválidos.';
    errEl.classList.remove('hidden');
    return;
  }
  if (user.ativo === false) {
    errEl.textContent = 'Este login está bloqueado. Procure o administrador da empresa.';
    errEl.classList.remove('hidden');
    return;
  }
  const empresa = platformState.empresas.find(emp => emp.id === user.empresaId && emp.ativa !== false);
  if (!empresa) {
    errEl.textContent = 'A empresa vinculada a este login está inativa.';
    errEl.classList.remove('hidden');
    return;
  }

  errEl.classList.add('hidden');
  setSession(user.id, empresa.id);
  currentModule = 'home';
  currentView = 'home';
  lastActiveModule = 'home';
  subpanelsExpanded = false;
  subpanelFilter = 'todos';
  searchTerm = '';
  syncActiveCompanyRef();
  applyAuthVisibility();
  updateSyncBadge(serverOnline);
  renderAll();
  showToast(`Bem-vindo(a), ${user.nome}! (${empresa.nome})`);
}

async function logout() {
  const wasCloud = Boolean(cloudSession);
  unsubscribeCloudRealtime();
  cloudSession = null;
  clearSession();
  if (wasCloud && fcSbClient) {
    try { await fcSbClient.auth.signOut(); } catch (_) {}
    platformState = loadPlatformState();
    syncActiveCompanyRef();
  }
  currentModule = 'home';
  currentView = 'home';
  subpanelsExpanded = false;
  closeUserDropdown();
  closeModal();
  applyAuthVisibility();
  switchAuthTab('login');
  updateSyncBadge(serverOnline);
}

function applyAuthVisibility() {
  const user = getLoggedUser();
  const emp = getCurrentEmpresa();
  const loginScreen = document.getElementById('login-screen');
  const appShell = document.getElementById('app-shell');

  if (!user || !emp) {
    loginScreen.classList.remove('hidden');
    appShell.classList.add('hidden');
    return;
  }

  loginScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  syncActiveCompanyRef();

  const adminAccess = isAdmin();
  document.getElementById('dropdown-admin-option')?.classList.toggle('hidden', !adminAccess);
  if (!adminAccess && currentView === 'admin') {
    currentModule = 'home';
    currentView = 'home';
  }
}

function enterCompanyAsMaster(empresaId) {
  const user = getLoggedUser();
  if (!user || user.perfil !== 'admin_master') return;
  const emp = platformState.empresas.find(e => e.id === empresaId);
  if (!emp) return;
  setSession(user.id, empresaId);
  syncActiveCompanyRef();
  syncKanbanyBridge(false);
  currentModule = 'home';
  currentView = 'home';
  renderAll();
  showToast(`Acessando empresa: ${emp.nome}`);
}

async function clearCompanyCadastros() {
  const emp = getCurrentEmpresa();
  if (!emp) return;
  if (!confirm(`Deseja zerar TODOS os cadastros operacionais (motoristas, cavalos, veículos e históricos) da empresa "${emp.nome}"?`)) return;
  emp.dados = buildEmptyState();
  syncActiveCompanyRef();
  if (isCloudActive()) {
    await syncCloudChangesToSupabase({ clearAll: true });
    renderAll();
    showToast('Todos os cadastros da empresa foram zerados na nuvem!');
    return;
  }
  saveState();
  renderAll();
  showToast('Todos os cadastros operacionais foram zerados!');
}

async function resetCompanyDemoData() {
  const emp = getCurrentEmpresa();
  if (!emp) return;
  if (!confirm(`Deseja carregar todos os cadastros de teste na empresa "${emp.nome}"?`)) return;
  emp.dados = isCloudActive() ? buildMescladaState() : buildScenarioStateForEmpresa(emp);
  syncActiveCompanyRef();
  if (isCloudActive()) {
    await syncCloudChangesToSupabase({ clearAll: false });
    renderAll();
    showToast('Cadastros de demonstração carregados na nuvem!');
    return;
  }
  saveState();
  renderAll();
  showToast('Cadastros de teste carregados!');
}

// Helpers de Vínculo (Linkagem entre Painel Principal e Sub-painéis)
function getVehicleById(id) {
  return state.veiculosCarga.find(v => v.id === id) || null;
}

function getCavaloById(id) {
  return state.cavalos.find(c => c.id === id) || null;
}

function getMotoristaById(id) {
  return state.motoristas.find(m => m.id === id) || null;
}

function getActiveVehicleForMotorista(motoristaId) {
  return state.veiculosCarga.find(v => v.motoristaId === motoristaId && v.status !== 'vazia')
    || state.veiculosCarga.find(v => v.motoristaId === motoristaId)
    || null;
}

function getActiveVehicleForCavalo(cavaloId) {
  return state.veiculosCarga.find(v => v.cavaloId === cavaloId && v.status !== 'vazia')
    || state.veiculosCarga.find(v => v.cavaloId === cavaloId)
    || null;
}

function getSoloCavaloForMotorista(motoristaId) {
  return state.cavalos.find(c => c.motoristaId === motoristaId && c.status !== 'manutencao') || null;
}

function desatrelarCavaloMotorista(cavaloId) {
  const c = getCavaloById(cavaloId);
  if (!c) return;
  c.motoristaId = null;
  saveState();
  renderAll();
  showToast(`Cavalo ${c.placa} desatrelado.`);
}

function soltarVinculoVazio(vehicleId) {
  const v = getVehicleById(vehicleId);
  if (!v || v.status !== 'vazia') return;
  v.cavaloId = null;
  v.motoristaId = null;
  saveState();
  renderAll();
  showToast(`Vínculo de ${v.categoria} ${v.placa} liberado.`);
}

function detachDriverFromOtherUnits(motoristaId, exceptVehicleId = null) {
  if (!motoristaId) return;
  state.cavalos.forEach(item => {
    if (item.motoristaId === motoristaId) item.motoristaId = null;
  });
  state.veiculosCarga.forEach(item => {
    if (item.id !== exceptVehicleId && item.status === 'vazia' && item.motoristaId === motoristaId) {
      item.motoristaId = null;
    }
  });
}

function recordHistorico(entry) {
  state.historico = state.historico || [];
  state.historico.unshift({
    id: genId('hist'),
    data: formatNow(),
    usuario: getCurrentUser() || 'Operador',
    ...entry
  });
}

// Controle de Períodos (Folgas e Viagens por Motorista)
function formatDateTimeBR(isoString) {
  if (!isoString) return '—';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDurationExact(ms) {
  const safeMs = Math.max(0, ms || 0);
  const mins = Math.floor(safeMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)} min`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

function formatDaysCompact(ms) {
  const safeMs = Math.max(0, ms || 0);
  if (safeMs < 60000) return '0d';
  const hours = safeMs / 3600000;
  if (hours < 24) return `${Math.max(1, Math.round(hours))}h`;
  const days = safeMs / 86400000;
  if (days < 10) {
    const rounded = (Math.round(days * 2) / 2).toFixed(1).replace('.0', '');
    return `${rounded}d`;
  }
  return `${Math.round(days)}d`;
}

function recordDriverTimePeriod(motoristaId, period) {
  const m = getMotoristaById(motoristaId);
  if (!m || !period?.inicioEm || !period?.fimEm) return;
  const startMs = new Date(period.inicioEm).getTime();
  const endMs = new Date(period.fimEm).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return;

  if (!Array.isArray(m.registrosTempo)) m.registrosTempo = [];
  m.registrosTempo.unshift({
    id: genId('rt'),
    tipo: ['viagem', 'ferias', 'folga'].includes(period.tipo) ? period.tipo : 'folga',
    inicioEm: new Date(startMs).toISOString(),
    fimEm: new Date(endMs).toISOString(),
    veiculo: period.veiculo || '',
    carga: period.carga || '',
    destino: period.destino || '',
    encerramento: period.encerramento || '',
    obs: period.obs || '',
    registradoPor: period.registradoPor || getCurrentUser() || 'Operador'
  });
  m.registrosTempo.sort((a, b) => new Date(b.inicioEm).getTime() - new Date(a.inicioEm).getTime());
}

function closeActiveTripForVehicle(v, encerramentoLabel, fimIso = new Date().toISOString()) {
  if (!v || !v.motoristaId || v.status !== 'em_viagem' || !v.carga?.saidaTimestamp) return;
  recordDriverTimePeriod(v.motoristaId, {
    tipo: 'viagem',
    inicioEm: v.carga.saidaTimestamp,
    fimEm: fimIso,
    veiculo: formatVehicleSummary(v),
    carga: v.carga?.identificacao || '',
    destino: v.carga?.destino || '',
    encerramento: encerramentoLabel,
    obs: v.carga?.retornoObs || '',
    registradoPor: getCurrentUser() || 'Operador'
  });
}

function getDriverPeriodWindow(periodKey = '30d') {
  const nowMs = Date.now();
  if (periodKey === 'mes') {
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);
    return { startMs: startOfMonth.getTime(), endMs: nowMs, label: 'Mês Atual' };
  }
  if (periodKey === 'total') {
    return { startMs: 0, endMs: nowMs, label: 'Todo Histórico' };
  }
  return { startMs: nowMs - 30 * 86400000, endMs: nowMs, label: 'Últimos 30 dias' };
}

function computeDriverTimeStats(m, periodKey = '30d') {
  const win = getDriverPeriodWindow(periodKey);
  const rawSegments = [...(m.registrosTempo || [])].map(r => ({ ...r, ativo: false }));

  const eff = getEffectiveMotoristaStatus(m);
  const linked = getActiveVehicleForMotorista(m.id);
  if (linked && linked.status === 'em_viagem' && linked.carga?.saidaTimestamp) {
    rawSegments.unshift({
      id: 'active-viagem',
      tipo: 'viagem',
      inicioEm: linked.carga.saidaTimestamp,
      fimEm: new Date(win.endMs).toISOString(),
      veiculo: formatVehicleSummary(linked),
      carga: linked.carga?.identificacao || '',
      destino: linked.carga?.destino || '',
      encerramento: 'Viagem em andamento',
      obs: '',
      registradoPor: '',
      ativo: true
    });
  } else if (eff === 'folga' && (m.folgaInicioEm || m.ultimaFolgaEm)) {
    rawSegments.unshift({
      id: 'active-folga',
      tipo: 'folga',
      inicioEm: m.folgaInicioEm || m.ultimaFolgaEm,
      fimEm: new Date(win.endMs).toISOString(),
      encerramento: 'Folga em andamento',
      obs: m.obs || '',
      registradoPor: '',
      ativo: true
    });
  } else if (eff === 'ferias' && m.feriasInicioEm) {
    rawSegments.unshift({
      id: 'active-ferias',
      tipo: 'ferias',
      inicioEm: m.feriasInicioEm,
      fimEm: new Date(win.endMs).toISOString(),
      encerramento: m.feriasFimPrevista ? `Retorno previsto: ${formatDateBR(m.feriasFimPrevista)}` : 'Férias em andamento',
      obs: m.obs || '',
      registradoPor: '',
      ativo: true
    });
  }

  let viagemMs = 0;
  let folgaMs = 0;
  let feriasMs = 0;
  let viagemCount = 0;
  let folgaCount = 0;
  let feriasCount = 0;
  const items = [];

  rawSegments.forEach(seg => {
    const segStart = new Date(seg.inicioEm).getTime();
    const segEnd = new Date(seg.fimEm).getTime();
    if (Number.isNaN(segStart) || Number.isNaN(segEnd) || segEnd < segStart) return;

    const overlapMs = Math.max(0, Math.min(segEnd, win.endMs) - Math.max(segStart, win.startMs));
    if (overlapMs <= 0 && !seg.ativo) return;

    if (seg.tipo === 'viagem') {
      viagemMs += overlapMs;
      viagemCount += 1;
    } else if (seg.tipo === 'ferias') {
      feriasMs += overlapMs;
      feriasCount += 1;
    } else {
      folgaMs += overlapMs;
      folgaCount += 1;
    }

    items.push({
      ...seg,
      overlapMs,
      totalMs: Math.max(0, segEnd - segStart)
    });
  });

  items.sort((a, b) => {
    if (a.ativo !== b.ativo) return a.ativo ? -1 : 1;
    return new Date(b.inicioEm).getTime() - new Date(a.inicioEm).getTime();
  });

  return {
    periodLabel: win.label,
    viagemMs,
    folgaMs,
    feriasMs,
    viagemCount,
    folgaCount,
    feriasCount,
    items
  };
}

function openDriverHistoryModal(motoristaId) {
  driverHistoryManualOpen = false;
  openModal('historico_motorista', motoristaId);
}

function setDriverHistoryPeriod(periodKey) {
  driverHistoryPeriod = periodKey;
  if (activeModal && activeModal.type === 'historico_motorista') {
    renderDriverHistoryModalContent(activeModal.targetId);
  }
}

function toggleDriverManualForm() {
  driverHistoryManualOpen = !driverHistoryManualOpen;
  if (activeModal && activeModal.type === 'historico_motorista') {
    renderDriverHistoryModalContent(activeModal.targetId);
  }
}

function saveManualDriverPeriod(motoristaId) {
  const m = getMotoristaById(motoristaId);
  if (!m) return;
  const tipo = document.getElementById('f-rt-tipo')?.value || 'folga';
  const inicioVal = document.getElementById('f-rt-inicio')?.value || '';
  const fimVal = document.getElementById('f-rt-fim')?.value || '';
  const veiculoVal = document.getElementById('f-rt-veiculo')?.value.trim() || '';
  const obsVal = document.getElementById('f-rt-obs')?.value.trim() || '';

  if (!inicioVal || !fimVal) {
    alert('Informe a data de início e a data de término.');
    return;
  }

  const inicioDate = new Date(`${inicioVal}T08:00:00`);
  const fimDate = new Date(`${fimVal}T18:00:00`);
  if (fimDate.getTime() < inicioDate.getTime()) {
    alert('A data final não pode ser menor que a data inicial.');
    return;
  }

  const fimIso = fimDate.toISOString();
  recordDriverTimePeriod(m.id, {
    tipo,
    inicioEm: inicioDate.toISOString(),
    fimEm: fimIso,
    veiculo: tipo === 'viagem' ? (veiculoVal || 'Registro manual') : '',
    encerramento: 'Lançamento manual',
    obs: obsVal,
    registradoPor: getCurrentUser() || 'Operador'
  });

  if (tipo === 'folga') {
    const curLast = m.ultimaFolgaEm ? new Date(m.ultimaFolgaEm).getTime() : 0;
    if (fimDate.getTime() > curLast) {
      m.ultimaFolgaEm = fimIso;
    }
  }

  driverHistoryManualOpen = false;
  saveState();
  renderAll();
  renderDriverHistoryModalContent(m.id);
  const tipoLabel = tipo === 'ferias' ? 'Férias' : (tipo === 'folga' ? 'Folga' : 'Viagem');
  showToast(`${tipoLabel} registrada no histórico de ${m.nome}.`);
}

function deleteDriverTimeRecord(motoristaId, recordId) {
  const m = getMotoristaById(motoristaId);
  if (!m || !Array.isArray(m.registrosTempo)) return;
  if (!confirm('Remover este registro do histórico do motorista?')) return;
  m.registrosTempo = m.registrosTempo.filter(r => r.id !== recordId);
  saveState();
  renderAll();
  renderDriverHistoryModalContent(m.id);
  showToast('Registro removido do histórico.');
}

function renderDriverHistoryModalContent(motoristaId) {
  const m = getMotoristaById(motoristaId);
  if (!m) { closeModal(); return; }

  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const footerEl = document.getElementById('modal-footer');
  const modalCard = document.querySelector('#modal-backdrop .modal-card');
  if (modalCard) modalCard.classList.add('modal-wide');

  const stats = computeDriverTimeStats(m, driverHistoryPeriod);
  const eff = getEffectiveMotoristaStatus(m);
  const diasSemFolga = getDaysSince(m.ultimaFolgaEm);

  let statusTitle = 'Disponível';
  let statusBadge = 'badge-green';
  let statusSub = diasSemFolga === 0 ? 'Folga registrada hoje' : `${diasSemFolga}d desde a última folga`;
  if (eff === 'em_viagem') {
    statusTitle = 'Em Viagem';
    statusBadge = 'badge-purple';
  } else if (eff === 'carregado') {
    statusTitle = 'Carregado';
    statusBadge = 'badge-blue';
  } else if (eff === 'folga') {
    statusTitle = 'Em Folga';
    statusBadge = 'badge-amber';
    statusSub = `Iniciada há ${formatElapsed(m.folgaInicioEm || m.ultimaFolgaEm)}`;
  } else if (eff === 'ferias') {
    statusTitle = 'Em Férias';
    statusBadge = 'badge-cyan';
    statusSub = m.feriasFimPrevista
      ? `Iniciada há ${formatElapsed(m.feriasInicioEm)} • Prev. retorno ${formatDateBR(m.feriasFimPrevista)}`
      : `Iniciada há ${formatElapsed(m.feriasInicioEm)}`;
  }

  titleEl.textContent = `Histórico — ${m.nome}`;
  bodyEl.innerHTML = `
    <div class="driver-history-toolbar">
      <div class="admin-tabs-bar">
        <button type="button" class="admin-tab-btn ${driverHistoryPeriod === '30d' ? 'active' : ''}" onclick="setDriverHistoryPeriod('30d')">Últimos 30 dias</button>
        <button type="button" class="admin-tab-btn ${driverHistoryPeriod === 'mes' ? 'active' : ''}" onclick="setDriverHistoryPeriod('mes')">Mês Atual</button>
        <button type="button" class="admin-tab-btn ${driverHistoryPeriod === 'total' ? 'active' : ''}" onclick="setDriverHistoryPeriod('total')">Todo Histórico</button>
      </div>
      <button type="button" class="btn btn-sm btn-outline" onclick="toggleDriverManualForm()">
        ${driverHistoryManualOpen ? 'Fechar Lançamento' : '+ Lançar Manual'}
      </button>
    </div>

    <div class="driver-history-kpis">
      <div class="driver-kpi-card viagem">
        <div class="driver-kpi-label">Em Viagem</div>
        <div class="driver-kpi-value">${formatDaysCompact(stats.viagemMs)}</div>
        <div class="driver-kpi-sub">${stats.viagemCount} ${stats.viagemCount === 1 ? 'viagem' : 'viagens'} (${formatDurationExact(stats.viagemMs)})</div>
      </div>
      <div class="driver-kpi-card folga">
        <div class="driver-kpi-label">Em Folga</div>
        <div class="driver-kpi-value">${formatDaysCompact(stats.folgaMs)}</div>
        <div class="driver-kpi-sub">${stats.folgaCount} ${stats.folgaCount === 1 ? 'folga' : 'folgas'} (${formatDurationExact(stats.folgaMs)})</div>
      </div>
      <div class="driver-kpi-card ferias">
        <div class="driver-kpi-label">Em Férias</div>
        <div class="driver-kpi-value">${formatDaysCompact(stats.feriasMs)}</div>
        <div class="driver-kpi-sub">${stats.feriasCount} ${stats.feriasCount === 1 ? 'período' : 'períodos'} (${formatDurationExact(stats.feriasMs)})</div>
      </div>
      <div class="driver-kpi-card">
        <div class="driver-kpi-label">Situação Atual</div>
        <div style="margin-top:5px;"><span class="badge ${statusBadge}">${statusTitle}</span></div>
        <div class="driver-kpi-sub" style="margin-top:6px;">${statusSub}</div>
      </div>
    </div>

    ${driverHistoryManualOpen ? `
      <div class="admin-subbox admin-subbox-indigo" style="display:flex; flex-direction:column; gap:10px;">
        <div style="font-weight:700; font-size:13px; color:#312e81;">Lançar Folga, Férias ou Viagem Retroativa</div>
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">Tipo</label>
            <select class="form-select" id="f-rt-tipo">
              <option value="folga">Folga</option>
              <option value="ferias">Férias</option>
              <option value="viagem">Viagem</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Veículo / Carga (se viagem)</label>
            <input class="form-input" id="f-rt-veiculo" placeholder="Ex: Carreta ABC-1234 • NF-900" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">Data Início *</label>
            <input class="form-input" type="date" id="f-rt-inicio" value="${ymdFromNow(-2)}" />
          </div>
          <div class="form-field">
            <label class="form-label">Data Término *</label>
            <input class="form-input" type="date" id="f-rt-fim" value="${ymdFromNow(0)}" />
          </div>
        </div>
        <div class="form-field">
          <label class="form-label">Observação</label>
          <input class="form-input" id="f-rt-obs" placeholder="Ex: Folga compensatória, férias anuais ou rota interior" />
        </div>
        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-sm btn-outline" onclick="toggleDriverManualForm()">Cancelar</button>
          <button type="button" class="btn btn-sm btn-primary" onclick="saveManualDriverPeriod('${m.id}')">Salvar Registro</button>
        </div>
      </div>
    ` : ''}

    <div class="driver-timeline-list">
      ${!stats.items.length
        ? `<div class="empty-state" style="padding:20px;">Nenhum registro de viagem, folga ou férias em <strong>${stats.periodLabel}</strong>.</div>`
        : stats.items.map(it => {
          const isViagem = it.tipo === 'viagem';
          const isFerias = it.tipo === 'ferias';
          const badgeCls = isViagem ? 'badge-purple' : (isFerias ? 'badge-cyan' : 'badge-amber');
          const typeLabel = isViagem ? 'Viagem' : (isFerias ? 'Férias' : 'Folga');
          const titleTxt = isViagem
            ? (it.veiculo ? `Viagem — ${escapeHtml(it.veiculo)}` : 'Viagem')
            : (isFerias ? 'Período de Férias' : 'Período de Folga');
          const detailsParts = [];
          if (it.carga) detailsParts.push(it.carga);
          if (it.destino) detailsParts.push(`→ ${it.destino}`);
          if (it.encerramento && !it.ativo) detailsParts.push(it.encerramento);
          if (it.ativo && isFerias && it.encerramento) detailsParts.push(it.encerramento);
          if (it.obs) detailsParts.push(it.obs);

          return `
            <div class="driver-timeline-item ${isViagem ? 'viagem' : (isFerias ? 'ferias' : 'folga')}">
              <div class="driver-timeline-left">
                <div class="driver-timeline-title">
                  <span class="badge ${badgeCls}">${typeLabel}</span>
                  <span>${titleTxt}</span>
                  ${it.ativo ? '<span class="badge badge-green">Em andamento</span>' : ''}
                </div>
                <div class="driver-timeline-dates">
                  ${formatDateTimeBR(it.inicioEm)} → ${it.ativo ? 'Agora' : formatDateTimeBR(it.fimEm)}
                </div>
                ${(detailsParts.length || it.registradoPor) ? `
                  <div class="driver-timeline-meta">
                    ${escapeHtml(detailsParts.join(' • '))}${detailsParts.length && it.registradoPor ? ' • ' : ''}${it.registradoPor ? 'por @' + escapeHtml(it.registradoPor) : ''}
                  </div>
                ` : ''}
              </div>
              <div class="driver-timeline-right">
                <span class="meta-pill">${icon('clock', 12)} <strong>${formatDurationExact(it.totalMs)}</strong></span>
                ${!it.ativo ? `<button type="button" class="btn-remove-sm" onclick="deleteDriverTimeRecord('${m.id}', '${it.id}')" title="Remover registro">✕</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
    </div>
  `;

  footerEl.innerHTML = `
    <button type="button" class="btn btn-primary" onclick="closeModal()">Fechar</button>
  `;
}

// =========================================================
// MÓDULO MANUTENÇÃO & SOLICITAÇÕES À PROGRAMAÇÃO
// =========================================================

function formatDateShortBR(isoString) {
  if (!isoString) return '—';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function getFleetUnit(kind, id) {
  return kind === 'cavalo' ? getCavaloById(id) : getVehicleById(id);
}

function parseUnitRef(ref) {
  const [kind, ...rest] = String(ref || '').split(':');
  return { kind: kind === 'cavalo' ? 'cavalo' : 'veiculo', id: rest.join(':') };
}

function getUnitCategoria(unit, kind) {
  return kind === 'cavalo' ? 'Cavalo' : (unit?.categoria || 'Veículo');
}

function getUnitLabel(unit, kind) {
  if (!unit) return 'Veículo';
  return `${getUnitCategoria(unit, kind)} ${unit.placa}`;
}

function getUnitInMaintenance(unit, kind) {
  if (!unit) return false;
  return kind === 'cavalo'
    ? unit.status === 'manutencao'
    : (unit.status === 'vazia' && Boolean(unit.manutencao));
}

function getUnitReadOnlyStatusInfo(unit, kind) {
  if (getUnitInMaintenance(unit, kind)) {
    return { label: 'Em Manutenção', badgeClass: 'badge-amber' };
  }
  if (kind === 'cavalo') {
    const eff = getEffectiveCavaloStatus(unit);
    if (eff === 'em_viagem') return { label: 'Em Viagem', badgeClass: 'badge-purple' };
    if (eff === 'engatado') return { label: 'Engatado', badgeClass: 'badge-blue' };
    return { label: 'Disponível', badgeClass: 'badge-green' };
  }
  if (unit.status === 'em_viagem') return { label: 'Em Viagem', badgeClass: 'badge-purple' };
  if (unit.status === 'carregada') return { label: 'Carregada', badgeClass: 'badge-blue' };
  return { label: 'Vazia / Disponível', badgeClass: 'badge-green' };
}

function getDaysWithoutMaintenanceInfo(unit) {
  if (!unit?.ultimaManutencaoEm) {
    return { days: null, text: 'Sem manutenção anterior', pillClass: '' };
  }
  const days = getDaysSince(unit.ultimaManutencaoEm);
  if (days === 0) return { days: 0, text: 'Manutenção hoje', pillClass: 'ok' };
  return {
    days,
    text: `${days}d sem manutenção`,
    pillClass: days >= 45 ? 'danger' : (days >= 30 ? 'warn' : '')
  };
}

function getAllMaintenanceEntries() {
  const cavs = (state.cavalos || []).map(c => ({
    kind: 'cavalo',
    unit: c,
    categoria: 'Cavalo',
    placa: c.placa,
    modelo: c.modelo || '',
    inMaintenance: getUnitInMaintenance(c, 'cavalo'),
    solicitacao: c.solicitacaoManutencao || null,
    manutencaoAtiva: c.manutencaoAtiva || null
  }));
  const carga = (state.veiculosCarga || []).map(v => ({
    kind: 'veiculo',
    unit: v,
    categoria: v.categoria,
    placa: v.placa,
    modelo: v.subtipo || '',
    inMaintenance: getUnitInMaintenance(v, 'veiculo'),
    solicitacao: v.solicitacaoManutencao || null,
    manutencaoAtiva: v.manutencaoAtiva || null
  }));
  return [...cavs, ...carga];
}

const MAINT_TYPES = [
  'Corretiva',
  'Preventiva',
  'Mecânica / Motor',
  'Elétrica',
  'Freios / Pneumática',
  'Refrigeração / Baú',
  'Funilaria / Baú',
  'Pneus / Suspensão',
  'Acessórios / Segurança',
  'Revisão Geral'
];

function toggleCustomMaintTypeField(selectEl, customId) {
  const wrap = document.getElementById(`${customId}-wrap`);
  const input = document.getElementById(customId);
  if (!wrap || !input) return;
  const isCustom = selectEl?.value === '__outro__';
  wrap.classList.toggle('hidden', !isCustom);
  input.required = isCustom;
  if (isCustom) input.focus();
}

function buildMaintTypeFieldHtml(selectId, customId, currentValue = 'Corretiva', labelText = 'Tipo de Manutenção *') {
  const val = (currentValue || '').trim() || 'Corretiva';
  const isPreset = MAINT_TYPES.includes(val);
  return `
    <div class="form-field">
      <label class="form-label" for="${selectId}">${escapeHtml(labelText)}</label>
      <select class="form-select" id="${selectId}" onchange="toggleCustomMaintTypeField(this, '${customId}')">
        ${MAINT_TYPES.map(t => `<option value="${escapeHtml(t)}" ${t === val ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        <option value="__outro__" ${!isPreset ? 'selected' : ''}>Outro (personalizado)</option>
      </select>
    </div>
    <div class="form-field ${isPreset ? 'hidden' : ''}" id="${customId}-wrap">
      <label class="form-label" for="${customId}">Qual o tipo de manutenção? *</label>
      <input class="form-input" id="${customId}" value="${escapeHtml(!isPreset ? val : '')}" placeholder="Ex: Calibragem, Refrigeração, Inspeção..." ${!isPreset ? 'required' : ''} />
    </div>
  `;
}

function readMaintTypeInput(selectId, customId, fallback = 'Corretiva') {
  const sel = document.getElementById(selectId)?.value || fallback;
  if (sel === '__outro__') {
    return (document.getElementById(customId)?.value || '').trim() || fallback;
  }
  return sel;
}

function getFleetSolicitationCounts() {
  const cavalosSolic = (state.cavalos || []).filter(c => !getUnitInMaintenance(c, 'cavalo') && Boolean(c.solicitacaoManutencao));
  const trucksSolic = (state.veiculosCarga || []).filter(v => MOTORIZED_CARGO_CATEGORIES.includes(v.categoria) && !getUnitInMaintenance(v, 'veiculo') && Boolean(v.solicitacaoManutencao));
  const carretasSolic = (state.veiculosCarga || []).filter(v => v.categoria === 'Carreta' && !getUnitInMaintenance(v, 'veiculo') && Boolean(v.solicitacaoManutencao));

  const motorizados = cavalosSolic.length + trucksSolic.length;
  const carretas = carretasSolic.length;
  return {
    cavalos: cavalosSolic.length,
    trucks: trucksSolic.filter(v => v.categoria === 'Truck').length,
    tresQuartos: trucksSolic.filter(v => v.categoria === '3/4').length,
    fiorinos: trucksSolic.filter(v => v.categoria === 'Fiorino').length,
    motorizados,
    carretas,
    total: motorizados + carretas
  };
}

function getMaintenanceDashboardCounts() {
  const all = getAllMaintenanceEntries();
  return {
    naOficina: all.filter(e => e.inMaintenance).length,
    solicitadas: all.filter(e => !e.inMaintenance && Boolean(e.solicitacao)).length,
    historicoTotal: getAllMaintenanceRecords().length
  };
}

function normalizeMaintenanceServices(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(item => item && String(item.descricao || '').trim())
    .map(item => ({
      id: item.id || genId('svc'),
      descricao: String(item.descricao).trim(),
      aprovado: Boolean(item.aprovado),
      aprovadoEm: item.aprovado ? (item.aprovadoEm || null) : null,
      aprovadoPor: item.aprovado ? (item.aprovadoPor || '') : ''
    }));
}

function parseServicesLines(text) {
  return String(text || '')
    .split(/[\n;]+/)
    .map(s => s.trim())
    .filter(Boolean)
    .map(descricao => ({
      id: genId('svc'),
      descricao,
      aprovado: false,
      aprovadoEm: null,
      aprovadoPor: ''
    }));
}

function getServicesSummary(servicos) {
  const list = normalizeMaintenanceServices(servicos);
  const aprovados = list.filter(s => s.aprovado).length;
  return { total: list.length, aprovados, pendentes: list.length - aprovados, list };
}

function getDeadlineStatusInfo(prazoYmd, referenceIso = null) {
  if (!prazoYmd) {
    return { text: 'Sem prazo definido', shortText: 'Sem prazo', pillClass: '', badgeClass: 'badge-gray', overdue: false, noPrazo: null };
  }
  const parts = String(prazoYmd).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { text: 'Prazo inválido', shortText: '—', pillClass: '', badgeClass: 'badge-gray', overdue: false, noPrazo: null };
  }
  const br = formatDateBR(prazoYmd);
  const shortBr = br.slice(0, 5);
  const deadlineEndMs = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime();

  if (referenceIso) {
    const refMs = new Date(referenceIso).getTime();
    const ok = refMs <= deadlineEndMs;
    return {
      text: ok ? `Entregue no prazo (${shortBr})` : `Entregue c/ atraso (prazo ${shortBr})`,
      shortText: ok ? 'No prazo' : 'Atrasada',
      pillClass: ok ? 'ok' : 'danger',
      badgeClass: ok ? 'badge-green' : 'badge-red',
      overdue: !ok,
      noPrazo: ok
    };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expDay = new Date(parts[0], parts[1] - 1, parts[2]);
  const diffDays = Math.round((expDay.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) {
    return {
      text: `Prazo ${shortBr} (${Math.abs(diffDays)}d atraso)`,
      shortText: `${Math.abs(diffDays)}d atraso`,
      pillClass: 'danger',
      badgeClass: 'badge-red',
      overdue: true,
      noPrazo: false
    };
  }
  if (diffDays === 0) {
    return {
      text: `Vence hoje (${shortBr})`,
      shortText: 'Vence hoje',
      pillClass: 'warn',
      badgeClass: 'badge-amber',
      overdue: false,
      noPrazo: true
    };
  }
  return {
    text: `Prazo ${shortBr} (${diffDays}d)`,
    shortText: `Prazo ${shortBr}`,
    pillClass: 'ok',
    badgeClass: 'badge-green',
    overdue: false,
    noPrazo: true
  };
}

function getAllMaintenanceRecords() {
  const rows = [];
  getAllMaintenanceEntries().forEach(entry => {
    const label = getUnitLabel(entry.unit, entry.kind);
    if (entry.solicitacao && !entry.inMaintenance) {
      rows.push({
        id: entry.solicitacao.id,
        kind: entry.kind,
        unitId: entry.unit.id,
        veiculoLabel: label,
        categoria: entry.categoria,
        placa: entry.placa,
        estado: 'aguardando',
        solicitadaEm: entry.solicitacao.dataSolicitacaoEm,
        entradaEm: null,
        saidaEm: null,
        prazoConclusao: entry.solicitacao.prazoConclusao || '',
        noPrazo: null,
        esperaMs: Math.max(0, Date.now() - new Date(entry.solicitacao.dataSolicitacaoEm).getTime()),
        duracaoMs: 0,
        tipoManutencao: entry.solicitacao.tipoManutencao || (entry.solicitacao.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva'),
        motivo: entry.solicitacao.motivo || 'Manutenção solicitada',
        urgencia: entry.solicitacao.urgencia || 'media',
        servicos: normalizeMaintenanceServices(entry.solicitacao.servicos),
        solicitante: entry.solicitacao.solicitante || ''
      });
    }
    if (entry.inMaintenance && entry.manutencaoAtiva) {
      const a = entry.manutencaoAtiva;
      rows.push({
        id: a.id,
        kind: entry.kind,
        unitId: entry.unit.id,
        veiculoLabel: label,
        categoria: entry.categoria,
        placa: entry.placa,
        estado: 'oficina',
        solicitadaEm: a.solicitadaEm || null,
        entradaEm: a.entradaEm,
        saidaEm: null,
        prazoConclusao: a.prazoConclusao || '',
        noPrazo: a.prazoConclusao ? getDeadlineStatusInfo(a.prazoConclusao).noPrazo : null,
        esperaMs: a.esperaMs || 0,
        duracaoMs: Math.max(0, Date.now() - new Date(a.entradaEm).getTime()),
        tipoManutencao: a.tipoManutencao || (a.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva'),
        motivo: a.motivo || 'Manutenção em oficina',
        urgencia: a.urgencia || 'media',
        tipoEntrada: a.tipoEntrada || 'direta',
        servicos: normalizeMaintenanceServices(a.servicos),
        solicitante: a.solicitadoPor || a.entradaPor || ''
      });
    }
    (entry.unit.historicoManutencao || []).forEach(h => {
      rows.push({
        id: h.id,
        kind: entry.kind,
        unitId: entry.unit.id,
        veiculoLabel: label,
        categoria: entry.categoria,
        placa: entry.placa,
        estado: 'concluida',
        solicitadaEm: h.solicitadaEm || null,
        entradaEm: h.entradaEm,
        saidaEm: h.saidaEm,
        prazoConclusao: h.prazoConclusao || '',
        noPrazo: typeof h.noPrazo === 'boolean' ? h.noPrazo : (h.prazoConclusao ? getDeadlineStatusInfo(h.prazoConclusao, h.saidaEm).noPrazo : null),
        esperaMs: h.esperaMs || 0,
        duracaoMs: h.duracaoMs || 0,
        tipoManutencao: h.tipoManutencao || (h.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva'),
        motivo: h.motivo || 'Manutenção concluída',
        urgencia: h.urgencia || 'media',
        tipoEntrada: h.tipoEntrada || (h.solicitadaEm ? 'solicitada' : 'direta'),
        servicos: normalizeMaintenanceServices(h.servicos),
        obsConclusao: h.obsConclusao || '',
        solicitante: h.concluidoPor || h.entradaPor || ''
      });
    });
  });

  rows.sort((a, b) => {
    const rank = st => (st === 'oficina' ? 0 : (st === 'aguardando' ? 1 : 2));
    if (rank(a.estado) !== rank(b.estado)) return rank(a.estado) - rank(b.estado);
    const dtA = new Date(a.entradaEm || a.solicitadaEm || 0).getTime();
    const dtB = new Date(b.entradaEm || b.solicitadaEm || 0).getTime();
    return dtB - dtA;
  });
  return rows;
}

function enterMaintenance(kind, id, opts = {}) {
  const unit = getFleetUnit(kind, id);
  if (!unit) return false;
  if (kind === 'cavalo') {
    if (getActiveVehicleForCavalo(id)) {
      alert(`O cavalo ${unit.placa} está engatado em um conjunto. Desengate antes de enviar para manutenção.`);
      return false;
    }
    unit.status = 'manutencao';
    unit.motoristaId = null;
  } else {
    if (unit.status !== 'vazia') {
      alert(`O veículo ${unit.placa} precisa estar Vazio para entrar em manutenção.`);
      return false;
    }
    unit.manutencao = true;
    unit.cavaloId = null;
    unit.motoristaId = null;
    unit.bitremParId = null;
    state.veiculosCarga.forEach(item => {
      if (item.bitremParId === unit.id) item.bitremParId = null;
    });
  }

  const nowIso = new Date().toISOString();
  const req = unit.solicitacaoManutencao;
  const solicitadaEm = req?.dataSolicitacaoEm || null;
  const esperaMs = solicitadaEm ? Math.max(0, new Date(nowIso).getTime() - new Date(solicitadaEm).getTime()) : 0;
  const diasSemManutAntes = unit.ultimaManutencaoEm ? getDaysSince(unit.ultimaManutencaoEm) : null;
  const tipoManutencao = (opts.tipoManutencao || '').trim() || req?.tipoManutencao || (req?.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');
  const motivo = (opts.motivo || '').trim() || req?.motivo || unit.obs || 'Manutenção em oficina';
  const prazoConclusao = (opts.prazoConclusao !== undefined ? opts.prazoConclusao : req?.prazoConclusao) || '';
  const servicos = Array.isArray(opts.servicos)
    ? normalizeMaintenanceServices(opts.servicos)
    : normalizeMaintenanceServices(req?.servicos);

  unit.manutencaoDesde = nowIso;
  unit.manutencaoAtiva = {
    id: genId('mnt'),
    solicitadaEm,
    entradaEm: nowIso,
    prazoConclusao,
    esperaMs,
    tipoManutencao,
    motivo,
    urgencia: req?.urgencia || 'media',
    diasSemManutAntes,
    tipoEntrada: solicitadaEm ? 'solicitada' : 'direta',
    servicos,
    solicitadoPor: req?.solicitante || '',
    entradaPor: getCurrentUser() || 'Operador'
  };
  unit.solicitacaoManutencao = null;

  if (subpanelFilter === 'solicitada') {
    const solCounts = getFleetSolicitationCounts();
    if ((currentView === 'cavalos' && solCounts.motorizados === 0) || (currentView === 'equipamentos' && solCounts.carretas === 0)) {
      subpanelFilter = 'todos';
    }
  }

  const label = getUnitLabel(unit, kind);
  recordHistorico({
    tipo: 'manutencao',
    acao: 'Entrada em Manutenção',
    veiculo: label,
    obs: solicitadaEm
      ? `[${tipoManutencao}] ${motivo} • Aguardou ${formatDaysCompact(esperaMs)} após solicitação`
      : `[${tipoManutencao}] ${motivo}`
  });

  saveState();
  renderAll();
  showToast(solicitadaEm
    ? `${label} entrou em manutenção (aguardou ${formatDaysCompact(esperaMs)} pós-solicitação).`
    : `${label} enviado para manutenção!`);
  return true;
}

function leaveMaintenance(kind, id, obsConclusao = '') {
  const unit = getFleetUnit(kind, id);
  if (!unit || !getUnitInMaintenance(unit, kind)) return false;

  const nowIso = new Date().toISOString();
  const active = unit.manutencaoAtiva || {
    id: genId('mnt'),
    solicitadaEm: null,
    entradaEm: unit.manutencaoDesde || nowIso,
    prazoConclusao: '',
    esperaMs: 0,
    tipoManutencao: 'Corretiva',
    motivo: unit.obs || 'Manutenção em oficina',
    urgencia: 'media',
    diasSemManutAntes: unit.ultimaManutencaoEm ? getDaysSince(unit.ultimaManutencaoEm) : null,
    tipoEntrada: 'direta',
    servicos: [],
    solicitadoPor: '',
    entradaPor: 'Sistema'
  };

  const duracaoMs = Math.max(0, new Date(nowIso).getTime() - new Date(active.entradaEm).getTime());
  const noPrazo = active.prazoConclusao
    ? getDeadlineStatusInfo(active.prazoConclusao, nowIso).noPrazo
    : null;
  if (!Array.isArray(unit.historicoManutencao)) unit.historicoManutencao = [];
  unit.historicoManutencao.unshift({
    ...active,
    saidaEm: nowIso,
    duracaoMs,
    noPrazo,
    servicos: normalizeMaintenanceServices(active.servicos),
    obsConclusao: obsConclusao || '',
    concluidoPor: getCurrentUser() || 'Operador'
  });

  unit.ultimaManutencaoEm = nowIso;
  unit.manutencaoAtiva = null;
  unit.manutencaoDesde = null;
  if (kind === 'cavalo') {
    unit.status = 'disponivel';
  } else {
    unit.manutencao = false;
  }

  const label = getUnitLabel(unit, kind);
  const prazoTag = noPrazo === true ? ' • No prazo' : (noPrazo === false ? ' • Com atraso' : '');
  recordHistorico({
    tipo: 'manutencao',
    acao: 'Liberado da Manutenção',
    veiculo: label,
    obs: `${active.motivo} • Ficou ${formatDurationExact(duracaoMs)} na oficina${prazoTag}${obsConclusao ? ' • ' + obsConclusao : ''}`
  });

  saveState();
  renderAll();
  showToast(`${label} liberado da manutenção após ${formatDurationExact(duracaoMs)}!`);
  return true;
}

function cancelarSolicitacaoManutencao(kind, id) {
  const unit = getFleetUnit(kind, id);
  if (!unit || !unit.solicitacaoManutencao) return;
  const label = getUnitLabel(unit, kind);
  if (!confirm(`Cancelar a solicitação de manutenção pendente para ${label}?`)) return;
  unit.solicitacaoManutencao = null;
  saveState();
  renderAll();
  showToast(`Solicitação de manutenção removida de ${label}.`);
}

function getCardPendingSolicitations(v) {
  const alerts = [];
  if (v?.solicitacaoManutencao) {
    alerts.push({
      kind: 'veiculo',
      unit: v,
      sourceLabel: `${v.categoria} ${v.placa}`,
      req: v.solicitacaoManutencao
    });
  }
  const cavalo = v?.cavaloId ? getCavaloById(v.cavaloId) : null;
  if (cavalo?.solicitacaoManutencao) {
    alerts.push({
      kind: 'cavalo',
      unit: cavalo,
      sourceLabel: `Cavalo ${cavalo.placa}`,
      req: cavalo.solicitacaoManutencao
    });
  }
  const bitremB2 = getBitremB2(v);
  if (bitremB2?.solicitacaoManutencao) {
    alerts.push({
      kind: 'veiculo',
      unit: bitremB2,
      sourceLabel: `Bitrem B2 ${bitremB2.placa}`,
      req: bitremB2.solicitacaoManutencao
    });
  }
  return alerts;
}

function toggleMaintNotif(trigger, e) {
  if (e) e.stopPropagation();
  const card = trigger.closest('.fleet-card, .resource-card');
  if (!card) return;
  const wasOpen = card.classList.contains('notif-open');
  closeAllCardMenus();
  if (!wasOpen) card.classList.add('notif-open');
}

function renderMaintNotifTrigger(alerts, unitKind = '', unitId = '', allowCancel = false) {
  if (!alerts || !alerts.length) return '';
  const hasHigh = alerts.some(a => a.req?.urgencia === 'alta');
  const titleHint = alerts.map(a => `${a.sourceLabel}: ${a.req?.motivo || ''}`).join(' | ');

  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="maint-notif-icon-btn" title="${escapeHtml(titleHint)}" aria-label="Notificação de manutenção">
        ${icon('wrench', 12)}
        <span class="maint-notif-dot" style="${hasHigh ? '' : 'background:#d97706;'}"></span>
      </button>
      <div class="maint-notif-popover" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>Solicitação de Manutenção (${alerts.length})</span>
          ${hasHigh ? '<span class="badge badge-red">Urgente</span>' : '<span class="badge badge-amber">Pendente</span>'}
        </div>
        ${alerts.map(a => {
          const req = a.req;
          const waitMs = Math.max(0, Date.now() - new Date(req.dataSolicitacaoEm).getTime());
          const prazoTxt = req.prazoConclusao ? ` • Prazo prev. ${formatDateShortBR(req.prazoConclusao)}` : '';
          const tipoTxt = req.tipoManutencao ? `<span class="badge badge-gray">${escapeHtml(req.tipoManutencao)}</span>` : '';
          return `
            <div class="maint-notif-entry">
              <div class="maint-notif-entry-top">
                <span>${escapeHtml(a.sourceLabel)}</span>
                <span style="display:inline-flex; align-items:center; gap:4px;">${tipoTxt}<span class="badge badge-amber">${formatDaysCompact(waitMs)}</span></span>
              </div>
              <div>${escapeHtml(req.motivo || 'Aguardando programação liberar')}</div>
              <div class="maint-notif-entry-meta">
                Solicitada em ${formatDateShortBR(req.dataSolicitacaoEm)}${prazoTxt}${req.solicitante ? ` • @${escapeHtml(req.solicitante)}` : ''}
              </div>
            </div>
          `;
        }).join('')}
        ${allowCancel && unitKind && unitId ? `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding-top:4px; border-top:1px solid rgba(15,23,42,0.07);">
            <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); openModal('editar_manutencao', '${unitKind}:${unitId}')">${icon('edit', 11)} Editar Tipo</button>
            <button type="button" class="maint-cancel-link" onclick="closeAllCardMenus(); cancelarSolicitacaoManutencao('${unitKind}', '${unitId}')">Cancelar solicitação</button>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function renderMaintInfoTrigger(unit, kind, active, docInfo) {
  const tipoLabel = (active?.tipoManutencao || '').trim() || (active?.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');
  const waitText = active?.solicitadaEm
    ? `Solicitada em ${formatDateShortBR(active.solicitadaEm)} • Demorou ${formatDaysCompact(active.esperaMs)} p/ entrar`
    : 'Entrada direta (sem solicitação prévia)';
  const entradaStr = active?.entradaEm ? `Entrada em ${formatDateTimeBR(active.entradaEm)}` : '';

  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="maint-info-icon-btn" title="Passe o mouse ou clique para ver informações da manutenção e documento" aria-label="Informações da manutenção">
        ${icon('info', 13)}
      </button>
      <div class="maint-notif-popover is-info" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>Informações da Manutenção</span>
          <span class="badge badge-blue">${escapeHtml(tipoLabel)}</span>
        </div>
        <div class="maint-popover-rows">
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Tipo de Manutenção</span>
            <span class="maint-popover-row-val"><strong>${escapeHtml(tipoLabel)}</strong></span>
          </div>
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Motivo / Ocorrência</span>
            <span class="maint-popover-row-val">${escapeHtml(active?.motivo || 'Manutenção em andamento')}</span>
          </div>
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Origem &amp; Entrada</span>
            <span class="maint-popover-row-val">${escapeHtml(waitText)}${entradaStr ? `<br/><span style="font-size:11px; color:#64748b;">${escapeHtml(entradaStr)}</span>` : ''}</span>
          </div>
          ${active?.diasSemManutAntes !== null && active?.diasSemManutAntes !== undefined ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Intervalo Anterior</span>
              <span class="maint-popover-row-val">Estava ${active.diasSemManutAntes}d sem manutenção</span>
            </div>
          ` : ''}
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Documento</span>
            <span class="maint-popover-row-val" style="${docInfo?.pillClass === 'danger' ? 'color:#b91c1c;font-weight:600;' : (docInfo?.pillClass === 'warn' ? 'color:#b45309;font-weight:600;' : '')}">${escapeHtml(docInfo?.text || 'Sem doc cadastrado')}</span>
          </div>
        </div>
        <div class="maint-popover-footer">
          <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); openModal('editar_manutencao', '${kind}:${unit.id}')">
            ${icon('edit', 12)} Editar Tipo / Dados
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderExposedCardServices(kind, unitId, targetObj, readOnly = false) {
  const svcSummary = getServicesSummary(targetObj?.servicos);
  const activeParts = getActivePurchasesForUnit(kind, unitId);
  const badgeCls = !svcSummary.total
    ? 'badge-gray'
    : (svcSummary.pendentes === 0 ? 'badge-green' : 'badge-blue');
  const titleText = readOnly ? 'Serviços Previstos' : 'Serviços';

  return `
    <div class="card-services-panel">
      <div class="card-services-head">
        <span class="card-services-title">
          ${titleText}
          <span class="badge ${badgeCls}">${svcSummary.aprovados}/${svcSummary.total}</span>
        </span>
        <button type="button" class="linked-link-btn" onclick="openServicesModal('${kind}', '${unitId}')" title="Gerenciar serviços e prazo">
          ${svcSummary.total ? '+ / Editar' : '+ Adicionar'}
        </button>
      </div>
      ${svcSummary.list.length ? `
        <div class="card-services-list">
          ${svcSummary.list.map(svc => {
            const linkedCmp = activeParts.find(c => c.servicoId === svc.id);
            const partTag = linkedCmp
              ? `<span class="badge badge-teal" title="${escapeHtml(linkedCmp.numero + ': ' + linkedCmp.item)}">${escapeHtml(getComprasStageInfo(linkedCmp.status).label)}</span>`
              : '';
            const tagsHtml = `${partTag}${svc.aprovado ? '<span class="card-svc-tag">Aprovado</span>' : ''}`;
            const tagsWrap = tagsHtml ? `<span class="card-svc-tags">${tagsHtml}</span>` : '';
            if (readOnly) {
              return `
                <div class="card-svc-row readonly ${svc.aprovado ? 'approved' : ''}">
                  <span class="card-svc-dot"></span>
                  <span class="card-svc-desc">${escapeHtml(svc.descricao)}</span>
                  ${tagsWrap}
                </div>
              `;
            }
            return `
              <div class="card-svc-row ${svc.aprovado ? 'approved' : ''}">
                <button type="button" class="card-svc-check" onclick="toggleMaintenanceServiceApproval('${kind}', '${unitId}', '${svc.id}')" title="${svc.aprovado ? 'Desmarcar aprovação' : 'Aprovar serviço'}" aria-label="${svc.aprovado ? 'Serviço aprovado' : 'Aprovar serviço'}">✓</button>
                <span class="card-svc-desc">${escapeHtml(svc.descricao)}</span>
                ${tagsWrap}
              </div>
            `;
          }).join('')}
        </div>
      ` : `
        <button type="button" class="card-svc-empty" onclick="openServicesModal('${kind}', '${unitId}')">
          Nenhum serviço lançado • + Adicionar
        </button>
      `}
    </div>
  `;
}

function getMaintenanceWorkflowTarget(unit, kind) {
  if (!unit) return null;
  if (getUnitInMaintenance(unit, kind) && unit.manutencaoAtiva) {
    return { target: unit.manutencaoAtiva, isOficina: true };
  }
  if (unit.solicitacaoManutencao) {
    return { target: unit.solicitacaoManutencao, isOficina: false };
  }
  return null;
}

function openServicesModal(kind, id) {
  openModal('gerenciar_servicos', `${kind}:${id}`);
}

function refreshServicesModalIfOpen(kind, id) {
  if (activeModal && activeModal.type === 'gerenciar_servicos' && activeModal.targetId === `${kind}:${id}`) {
    renderServicesModalContent(`${kind}:${id}`);
  }
}

function saveMaintenanceDeadline(kind, id) {
  const unit = getFleetUnit(kind, id);
  const wf = getMaintenanceWorkflowTarget(unit, kind);
  if (!wf) return;
  const input = document.getElementById('f-svc-prazo');
  wf.target.prazoConclusao = input?.value || '';
  saveState();
  renderAll();
  refreshServicesModalIfOpen(kind, id);
  showToast(wf.target.prazoConclusao ? `Prazo definido para ${formatDateBR(wf.target.prazoConclusao)}.` : 'Prazo removido.');
}

function addMaintenanceService(kind, id) {
  const unit = getFleetUnit(kind, id);
  const wf = getMaintenanceWorkflowTarget(unit, kind);
  if (!wf) return;
  const input = document.getElementById('f-svc-new-desc');
  const desc = (input?.value || '').trim();
  if (!desc) {
    alert('Descreva o serviço que será executado.');
    input?.focus();
    return;
  }
  if (!Array.isArray(wf.target.servicos)) wf.target.servicos = [];
  wf.target.servicos.push({
    id: genId('svc'),
    descricao: desc,
    aprovado: false,
    aprovadoEm: null,
    aprovadoPor: ''
  });
  saveState();
  renderAll();
  refreshServicesModalIfOpen(kind, id);
  showToast('Serviço adicionado à lista!');
}

function toggleMaintenanceServiceApproval(kind, id, serviceId) {
  const unit = getFleetUnit(kind, id);
  const wf = getMaintenanceWorkflowTarget(unit, kind);
  if (!wf || !Array.isArray(wf.target.servicos)) return;
  const svc = wf.target.servicos.find(s => s.id === serviceId);
  if (!svc) return;
  svc.aprovado = !svc.aprovado;
  svc.aprovadoEm = svc.aprovado ? new Date().toISOString() : null;
  svc.aprovadoPor = svc.aprovado ? (getCurrentUser() || 'Manutenção') : '';
  saveState();
  renderAll();
  refreshServicesModalIfOpen(kind, id);
  showToast(svc.aprovado ? `Serviço aprovado: ${svc.descricao}` : `Serviço marcado como pendente.`);
}

function removeMaintenanceService(kind, id, serviceId) {
  const unit = getFleetUnit(kind, id);
  const wf = getMaintenanceWorkflowTarget(unit, kind);
  if (!wf || !Array.isArray(wf.target.servicos)) return;
  wf.target.servicos = wf.target.servicos.filter(s => s.id !== serviceId);
  saveState();
  renderAll();
  refreshServicesModalIfOpen(kind, id);
  showToast('Serviço removido.');
}

function renderServicesModalContent(ref) {
  const { kind, id } = parseUnitRef(ref);
  const unit = getFleetUnit(kind, id);
  const wf = getMaintenanceWorkflowTarget(unit, kind);
  if (!unit || !wf) { closeModal(); return; }

  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const footerEl = document.getElementById('modal-footer');
  const modalCard = document.querySelector('#modal-backdrop .modal-card');
  if (modalCard) modalCard.classList.add('modal-wide');

  const summary = getServicesSummary(wf.target.servicos);
  const pct = summary.total ? Math.round((summary.aprovados / summary.total) * 100) : 0;
  const deadlineInfo = getDeadlineStatusInfo(wf.target.prazoConclusao);
  const allApproved = summary.total === 0 || summary.pendentes === 0;
  const tipoLabel = (wf.target.tipoManutencao || '').trim() || (wf.target.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');

  titleEl.textContent = `Serviços e Prazo — ${getUnitLabel(unit, kind)}`;
  bodyEl.innerHTML = `
    <div class="admin-subbox" style="display:flex; flex-direction:column; gap:10px;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <div>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="badge badge-blue">${escapeHtml(tipoLabel)}</span>
            <span style="font-weight:700; color:var(--text-main);">${escapeHtml(wf.target.motivo || 'Manutenção')}</span>
          </div>
          <div style="font-size:12px; color:#64748b; margin-top:2px;">${wf.isOficina ? `Na oficina há ${formatElapsed(wf.target.entradaEm)}` : `Solicitação aguardando Programação (${formatElapsed(wf.target.dataSolicitacaoEm)})`}</div>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <span class="badge ${deadlineInfo.badgeClass}">${escapeHtml(deadlineInfo.text)}</span>
          <button type="button" class="btn btn-sm btn-outline" onclick="openModal('editar_manutencao', '${kind}:${id}')">Editar Tipo</button>
        </div>
      </div>

      <div style="display:flex; align-items:flex-end; gap:8px; flex-wrap:wrap;">
        <div class="form-field" style="flex:1; min-width:190px;">
          <label class="form-label" for="f-svc-prazo">Prazo de Conclusão</label>
          <input class="form-input" type="date" id="f-svc-prazo" value="${escapeHtml(wf.target.prazoConclusao || '')}" />
        </div>
        <button type="button" class="btn btn-sm btn-outline" onclick="saveMaintenanceDeadline('${kind}', '${id}')">Salvar Prazo</button>
      </div>
    </div>

    <div class="svc-progress-wrap">
      <div class="svc-progress-head">
        <span>Progresso dos Serviços</span>
        <strong>${summary.aprovados} de ${summary.total} aprovados (${summary.total ? pct + '%' : 'nenhum item'})</strong>
      </div>
      <div class="maint-bar-track">
        <div class="maint-bar-fill" style="width:${pct}%; background:${allApproved && summary.total > 0 ? '#10b981' : '#6366f1'};"></div>
      </div>
    </div>

    <div style="display:flex; gap:8px; align-items:center;">
      <input class="form-input" id="f-svc-new-desc" placeholder="Adicionar serviço (ex: Troca de lona, Revisão elétrica...)" onkeydown="if(event.key==='Enter'){event.preventDefault();addMaintenanceService('${kind}','${id}');}" />
      <button type="button" class="btn btn-sm btn-primary" style="white-space:nowrap;" onclick="addMaintenanceService('${kind}', '${id}')">+ Adicionar Serviço</button>
    </div>

    <div class="svc-checklist">
      ${!summary.list.length
        ? '<div class="empty-state" style="padding:16px;">Nenhum serviço lançado ainda. Adicione acima os processos que serão feitos.</div>'
        : summary.list.map(svc => `
          <div class="svc-item ${svc.aprovado ? 'approved' : ''}">
            <div class="svc-item-left">
              <button type="button" class="svc-check-btn" onclick="toggleMaintenanceServiceApproval('${kind}', '${id}', '${svc.id}')" title="${svc.aprovado ? 'Desmarcar aprovação' : 'Aprovar serviço'}">✓</button>
              <div style="min-width:0;">
                <div class="svc-item-text">${escapeHtml(svc.descricao)}</div>
                <div class="svc-item-meta">
                  ${svc.aprovado
                    ? `Aprovado${svc.aprovadoEm ? ' em ' + formatDateTimeBR(svc.aprovadoEm) : ''}${svc.aprovadoPor ? ' por @' + escapeHtml(svc.aprovadoPor) : ''}`
                    : 'Pendente na oficina'}
                </div>
              </div>
            </div>
            <div class="svc-item-right">
              <button type="button" class="btn btn-sm ${svc.aprovado ? 'btn-green' : 'btn-outline'}" onclick="toggleMaintenanceServiceApproval('${kind}', '${id}', '${svc.id}')">
                ${svc.aprovado ? 'Aprovado ✓' : 'Aprovar'}
              </button>
              <button type="button" class="btn-remove-sm" onclick="removeMaintenanceService('${kind}', '${id}', '${svc.id}')" title="Remover serviço">✕</button>
            </div>
          </div>
        `).join('')}
    </div>
  `;

  footerEl.innerHTML = wf.isOficina
    ? `
      <button type="button" class="btn btn-outline" onclick="closeModal()">Fechar</button>
      <button type="button" class="btn ${allApproved ? 'btn-green' : 'btn-outline'}" onclick="openModal('concluir_manutencao', '${kind}:${id}')">
        ${allApproved ? 'Concluir / Liberar Veículo' : `Faltam ${summary.pendentes} p/ Aprovar`}
      </button>
    `
    : `<button type="button" class="btn btn-primary" onclick="closeModal()">Fechar</button>`;
}

function renderSvgDonut(segments, centerValue, centerLabel) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value || 0), 0);
  let offset = 0;

  const circles = total > 0
    ? segments.map(s => {
      const val = Math.max(0, s.value || 0);
      if (!val) return '';
      const len = (val / total) * c;
      const circle = `<circle cx="44" cy="44" r="${r}" fill="none" stroke="${s.color}" stroke-width="10" stroke-dasharray="${len.toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" stroke-linecap="butt" />`;
      offset += len;
      return circle;
    }).join('')
    : '';

  return `
    <div class="maint-donut-wrap">
      <svg class="maint-donut-svg" viewBox="0 0 88 88" aria-hidden="true">
        <circle cx="44" cy="44" r="${r}" fill="none" stroke="rgba(148, 163, 184, 0.16)" stroke-width="10" />
        ${circles}
      </svg>
      <div class="maint-donut-center">
        <div class="maint-donut-pct">${escapeHtml(centerValue)}</div>
        <div class="maint-donut-lbl">${escapeHtml(centerLabel)}</div>
      </div>
    </div>
  `;
}

function renderManutencaoCharts() {
  const all = getAllMaintenanceEntries();
  const totalFrota = all.length;
  const emManutencao = all.filter(e => e.inMaintenance).length;
  const aguardando = all.filter(e => !e.inMaintenance && Boolean(e.solicitacao)).length;
  const livresOp = Math.max(0, totalFrota - emManutencao - aguardando);
  const dispPct = totalFrota ? Math.round(((totalFrota - emManutencao) / totalFrota) * 100) : 100;

  const records = getAllMaintenanceRecords();
  const slaRecords = records.filter(r => r.estado === 'concluida' && typeof r.noPrazo === 'boolean');
  const activeOverdue = records.filter(r => r.estado === 'oficina' && r.prazoConclusao && getDeadlineStatusInfo(r.prazoConclusao).overdue).length;
  const onTimeCount = slaRecords.filter(r => r.noPrazo).length;
  const lateCount = slaRecords.filter(r => !r.noPrazo).length;
  const totalSla = onTimeCount + lateCount;
  const onTimePct = totalSla ? Math.round((onTimeCount / totalSla) * 100) : null;

  const esperaList = records.filter(r => r.solicitadaEm && (r.estado !== 'aguardando' || r.esperaMs > 0));
  const avgEsperaMs = esperaList.length
    ? Math.round(esperaList.reduce((acc, r) => acc + (r.esperaMs || 0), 0) / esperaList.length)
    : 0;
  const concluidas = records.filter(r => r.estado === 'concluida');
  const avgOficinaMs = concluidas.length
    ? Math.round(concluidas.reduce((acc, r) => acc + (r.duracaoMs || 0), 0) / concluidas.length)
    : 0;
  const semManutList = all.filter(e => !e.inMaintenance && e.unit.ultimaManutencaoEm).map(e => getDaysSince(e.unit.ultimaManutencaoEm));
  const avgSemManutDias = semManutList.length
    ? Math.round(semManutList.reduce((a, b) => a + b, 0) / semManutList.length)
    : 0;
  const alerta30d = semManutList.filter(d => d >= 30).length;

  const esperaPct = Math.min(100, Math.round((avgEsperaMs / (7 * 86400000)) * 100));
  const oficinaPct = Math.min(100, Math.round((avgOficinaMs / (7 * 86400000)) * 100));
  const semPct = Math.min(100, Math.round((avgSemManutDias / 60) * 100));

  return `
    <section class="maint-charts-grid">
      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Disponibilidade da Frota</div>
            <div class="maint-chart-sub">${totalFrota} veículos cadastrados</div>
          </div>
          <span class="badge ${dispPct >= 80 ? 'badge-green' : 'badge-amber'}">${totalFrota - emManutencao}/${totalFrota} ativos</span>
        </div>
        <div class="maint-donut-row">
          ${renderSvgDonut([
            { value: livresOp, color: '#10b981' },
            { value: aguardando, color: '#6366f1' },
            { value: emManutencao, color: '#f59e0b' }
          ], `${dispPct}%`, 'Disponível')}
          <div class="maint-chart-legend">
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#10b981;"></span>Operação livre</span>
              <strong>${livresOp}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#6366f1;"></span>Aguard. Prog.</span>
              <strong>${aguardando}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#f59e0b;"></span>Em Manutenção</span>
              <strong>${emManutencao}</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Entrega no Prazo</div>
            <div class="maint-chart-sub">Cumprimento do prazo na oficina</div>
          </div>
          ${activeOverdue > 0 ? `<span class="badge badge-red">${activeOverdue} em atraso</span>` : `<span class="badge badge-green">Em dia</span>`}
        </div>
        <div class="maint-donut-row">
          ${renderSvgDonut(
            totalSla
              ? [{ value: onTimeCount, color: '#10b981' }, { value: lateCount, color: '#ef4444' }]
              : [],
            onTimePct !== null ? `${onTimePct}%` : '—',
            'No prazo'
          )}
          <div class="maint-chart-legend">
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#10b981;"></span>No prazo</span>
              <strong>${onTimeCount}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#ef4444;"></span>Com atraso</span>
              <strong>${lateCount}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#94a3b8;"></span>Em atraso agora</span>
              <strong>${activeOverdue}</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Tempos &amp; Prevenção</div>
            <div class="maint-chart-sub">Médias operacionais e gargalos</div>
          </div>
          ${alerta30d > 0 ? `<span class="badge badge-amber">${alerta30d} &ge;30d</span>` : ''}
        </div>
        <div class="maint-bar-list">
          <div class="maint-bar-item">
            <div class="maint-bar-top">
              <span>Espera p/ Programação liberar</span>
              <strong>${esperaList.length ? formatDaysCompact(avgEsperaMs) : '—'}</strong>
            </div>
            <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${esperaList.length ? Math.max(8, esperaPct) : 0}%; background:#6366f1;"></div></div>
          </div>
          <div class="maint-bar-item">
            <div class="maint-bar-top">
              <span>Tempo médio na oficina</span>
              <strong>${concluidas.length ? formatDaysCompact(avgOficinaMs) : '—'}</strong>
            </div>
            <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${concluidas.length ? Math.max(8, oficinaPct) : 0}%; background:#f59e0b;"></div></div>
          </div>
          <div class="maint-bar-item">
            <div class="maint-bar-top">
              <span>Média sem manutenção (frota)</span>
              <strong>${semManutList.length ? `${avgSemManutDias}d` : '—'}</strong>
            </div>
            <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${semManutList.length ? Math.max(8, semPct) : 0}%; background:${avgSemManutDias >= 30 ? '#ef4444' : '#10b981'};"></div></div>
          </div>
        </div>
      </div>
    </section>
  `;
}

function openMaintenanceHistoryModal(kind, id) {
  openModal('historico_manutencao', `${kind}:${id}`);
}

function renderMaintenanceHistoryModalContent(ref) {
  const { kind, id } = parseUnitRef(ref);
  const unit = getFleetUnit(kind, id);
  if (!unit) { closeModal(); return; }

  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const footerEl = document.getElementById('modal-footer');
  const modalCard = document.querySelector('#modal-backdrop .modal-card');
  if (modalCard) modalCard.classList.add('modal-wide');

  const inMaint = getUnitInMaintenance(unit, kind);
  const active = unit.manutencaoAtiva;
  const req = unit.solicitacaoManutencao;
  const semInfo = getDaysWithoutMaintenanceInfo(unit);
  const completed = unit.historicoManutencao || [];

  const totalOficinaMs = completed.reduce((acc, h) => acc + (h.duracaoMs || 0), 0)
    + (inMaint && active ? Math.max(0, Date.now() - new Date(active.entradaEm).getTime()) : 0);
  const totalStops = completed.length + (inMaint ? 1 : 0);

  const waitEntries = [];
  if (inMaint && active?.solicitadaEm) waitEntries.push(active.esperaMs || 0);
  completed.forEach(h => { if (h.solicitadaEm) waitEntries.push(h.esperaMs || 0); });
  if (!inMaint && req?.dataSolicitacaoEm) {
    waitEntries.push(Math.max(0, Date.now() - new Date(req.dataSolicitacaoEm).getTime()));
  }
  const avgWaitMs = waitEntries.length
    ? Math.round(waitEntries.reduce((a, b) => a + b, 0) / waitEntries.length)
    : 0;

  titleEl.textContent = `Histórico de Manutenção — ${getUnitLabel(unit, kind)}`;
  bodyEl.innerHTML = `
    <div class="driver-history-kpis">
      <div class="driver-kpi-card">
        <div class="driver-kpi-label">Dias sem Manutenção</div>
        <div class="driver-kpi-value">${semInfo.days !== null ? `${semInfo.days}d` : '—'}</div>
        <div class="driver-kpi-sub">${unit.ultimaManutencaoEm ? `Última conclusão: ${formatDateBR(unit.ultimaManutencaoEm.slice(0, 10))}` : 'Sem revisão anterior'}</div>
      </div>
      <div class="driver-kpi-card folga">
        <div class="driver-kpi-label">Dias na Manutenção</div>
        <div class="driver-kpi-value">${formatDaysCompact(totalOficinaMs)}</div>
        <div class="driver-kpi-sub">${totalStops} ${totalStops === 1 ? 'parada' : 'paradas'} (${formatDurationExact(totalOficinaMs)})</div>
      </div>
      <div class="driver-kpi-card viagem">
        <div class="driver-kpi-label">Espera pós-solicitação</div>
        <div class="driver-kpi-value">${waitEntries.length ? formatDaysCompact(avgWaitMs) : '—'}</div>
        <div class="driver-kpi-sub">${waitEntries.length ? 'Média até Programação liberar' : 'Nenhuma solicitação registrada'}</div>
      </div>
    </div>

    <div class="driver-timeline-list">
      ${inMaint && active ? (() => {
        const svcSum = getServicesSummary(active.servicos);
        const dl = getDeadlineStatusInfo(active.prazoConclusao);
        const tipoMnt = active.tipoManutencao ? `<span class="badge badge-gray">${escapeHtml(active.tipoManutencao)}</span>` : '';
        return `
          <div class="driver-timeline-item folga">
            <div class="driver-timeline-left">
              <div class="driver-timeline-title">
                <span class="badge badge-amber">Em Manutenção Agora</span>
                ${tipoMnt}
                <span>${escapeHtml(active.motivo)}</span>
                ${active.prazoConclusao ? `<span class="badge ${dl.badgeClass}">${escapeHtml(dl.text)}</span>` : ''}
              </div>
              <div class="driver-timeline-dates">
                Entrada: ${formatDateTimeBR(active.entradaEm)} → Em andamento
              </div>
              <div class="driver-timeline-meta">
                ${active.solicitadaEm
                  ? `Solicitada em ${formatDateTimeBR(active.solicitadaEm)} • Demorou <strong>${formatDurationExact(active.esperaMs)}</strong> p/ entrar`
                  : 'Entrada direta (sem solicitação prévia)'}${active.diasSemManutAntes !== null ? ` • Estava ${active.diasSemManutAntes}d sem manutenção` : ''}${svcSum.total ? ` • Serviços: ${svcSum.aprovados}/${svcSum.total} aprovados` : ''}
              </div>
            </div>
            <div class="driver-timeline-right">
              <span class="meta-pill warn">${icon('clock', 12)} <strong>${formatElapsed(active.entradaEm)}</strong></span>
            </div>
          </div>
        `;
      })() : ''}

      ${!inMaint && req ? `
        <div class="driver-timeline-item viagem">
          <div class="driver-timeline-left">
            <div class="driver-timeline-title">
              <span class="badge badge-blue">Aguardando Programação</span>
              ${req.tipoManutencao ? `<span class="badge badge-gray">${escapeHtml(req.tipoManutencao)}</span>` : ''}
              <span>${escapeHtml(req.motivo)}</span>
              ${req.prazoConclusao ? `<span class="badge badge-gray">Prazo prev. ${formatDateShortBR(req.prazoConclusao)}</span>` : ''}
            </div>
            <div class="driver-timeline-dates">
              Solicitada em ${formatDateTimeBR(req.dataSolicitacaoEm)} • Ainda em operação
            </div>
            <div class="driver-timeline-meta">
              Aguardando liberação há <strong>${formatElapsed(req.dataSolicitacaoEm)}</strong>${req.solicitante ? ` • por @${escapeHtml(req.solicitante)}` : ''}
            </div>
          </div>
          <div class="driver-timeline-right">
            <span class="meta-pill">${icon('clock', 12)} ${formatDaysCompact(Math.max(0, Date.now() - new Date(req.dataSolicitacaoEm).getTime()))}</span>
          </div>
        </div>
      ` : ''}

      ${!completed.length && !(inMaint && active) && !req ? `
        <div class="empty-state" style="padding:20px;">Nenhum histórico de manutenção registrado para este veículo ainda.</div>
      ` : ''}

      ${completed.map(h => {
        const dl = h.prazoConclusao ? getDeadlineStatusInfo(h.prazoConclusao, h.saidaEm) : null;
        const svcSum = getServicesSummary(h.servicos);
        return `
          <div class="driver-timeline-item">
            <div class="driver-timeline-left">
              <div class="driver-timeline-title">
                <span class="badge badge-green">Concluída</span>
                ${h.tipoManutencao ? `<span class="badge badge-gray">${escapeHtml(h.tipoManutencao)}</span>` : ''}
                <span>${escapeHtml(h.motivo || 'Manutenção')}</span>
                ${dl ? `<span class="badge ${dl.badgeClass}">${escapeHtml(dl.shortText)}</span>` : ''}
              </div>
              <div class="driver-timeline-dates">
                ${formatDateTimeBR(h.entradaEm)} → ${formatDateTimeBR(h.saidaEm)}
              </div>
              <div class="driver-timeline-meta">
                ${h.solicitadaEm
                  ? `Solicitada em ${formatDateShortBR(h.solicitadaEm)} • Demorou ${formatDurationExact(h.esperaMs)} p/ entrar`
                  : 'Entrada direta'}${svcSum.total ? ` • ${svcSum.aprovados}/${svcSum.total} serviços aprovados` : ''}${h.obsConclusao ? ` • ${escapeHtml(h.obsConclusao)}` : ''}${h.concluidoPor ? ` • por @${escapeHtml(h.concluidoPor)}` : ''}
              </div>
            </div>
            <div class="driver-timeline-right">
              <span class="meta-pill">${icon('wrench', 12)} <strong>${formatDurationExact(h.duracaoMs)}</strong></span>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  const actionBtn = inMaint
    ? `<button type="button" class="btn btn-outline" onclick="openServicesModal('${kind}', '${id}')">Serviços / Prazo</button><button type="button" class="btn btn-green" onclick="openModal('concluir_manutencao', '${kind}:${id}')">Concluir / Liberar</button>`
    : `<button type="button" class="btn btn-outline" onclick="openModal('solicitar_manutencao', '${kind}:${id}')">${req ? 'Editar Solicitação' : '+ Solicitar Manutenção'}</button>`;

  footerEl.innerHTML = `
    ${actionBtn}
    <button type="button" class="btn btn-primary" onclick="closeModal()">Fechar</button>
  `;
}

function getParentB1ForB2(b2Id) {
  return state.veiculosCarga.find(v => v.bitremParId === b2Id) || null;
}

function getBitremB2(v) {
  return v && v.bitremParId ? getVehicleById(v.bitremParId) : null;
}

function isBitremAcoplado(v) {
  return Boolean(v && v.categoria === 'Carreta' && v.bitremPosicao === 'B1' && v.bitremParId);
}

function formatCarretaMeta(v) {
  if (v.categoria !== 'Carreta') {
    return [v.tipoBau, v.subtipo].filter(Boolean).join(' • ');
  }
  const parts = [v.tipoBau || 'Baú Convencional'];
  if (v.bitremPosicao) parts.push(`Bitrem ${v.bitremPosicao}`);
  if (v.subtipo) parts.push(v.subtipo);
  return parts.join(' • ');
}

function getAvailableB2List(currentB2Id = '') {
  return state.veiculosCarga.filter(item => {
    if (item.categoria !== 'Carreta' || item.bitremPosicao !== 'B2') return false;
    if (item.id === currentB2Id) return true;
    if (item.manutencao) return false;
    if (item.status === 'em_viagem') return false;
    const parent = getParentB1ForB2(item.id);
    return !parent;
  });
}

function desacoplarB2(b1Id) {
  const v = getVehicleById(b1Id);
  if (!v || !v.bitremParId) return;
  const b2 = getVehicleById(v.bitremParId);
  v.bitremParId = null;
  saveState();
  renderAll();
  showToast(`Bitrem B2 ${b2 ? b2.placa : ''} desacoplada de ${v.placa}.`);
}

function getEffectiveMotoristaStatus(motorista) {
  const linked = getActiveVehicleForMotorista(motorista.id);
  if (linked) {
    if (linked.status === 'em_viagem') return 'em_viagem';
    if (linked.status === 'carregada') return 'carregado';
  }
  if (motorista.status === 'ferias') return 'ferias';
  return motorista.status === 'folga' ? 'folga' : 'disponivel';
}

function getEffectiveCavaloStatus(cavalo) {
  if (cavalo.status === 'manutencao') return 'manutencao';
  const linked = getActiveVehicleForCavalo(cavalo.id);
  if (linked) {
    if (linked.status === 'em_viagem') return 'em_viagem';
    return 'engatado';
  }
  return 'disponivel';
}

function getCategoryBadgeClass(cat) {
  if (cat === 'Carreta') return 'badge-carreta';
  if (cat === 'Truck') return 'badge-truck';
  if (cat === 'Fiorino') return 'badge-fiorino';
  return 'badge-34';
}

function getStatusLabel(status) {
  if (status === 'vazia') return 'Vazia';
  if (status === 'carregada') return 'Carregada';
  return 'Em Viagem';
}

function formatVehicleSummary(v) {
  const cavalo = v.cavaloId ? getCavaloById(v.cavaloId) : null;
  if (v.categoria === 'Carreta' && cavalo) {
    return `Carreta ${v.placa} + Cavalo ${cavalo.placa}`;
  }
  return `${v.categoria} ${v.placa}`;
}

// Navegação
function syncSidebarCollapsedUI() {
  const sidebar = document.getElementById('sidebar');
  const btn = document.getElementById('sidebar-collapse-btn');
  if (sidebar) sidebar.classList.toggle('collapsed', sidebarCollapsed);
  if (btn) {
    btn.title = sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', sidebarCollapsed ? 'false' : 'true');
  }
}

function toggleSidebarCollapse(e) {
  if (e) e.stopPropagation();
  sidebarCollapsed = !sidebarCollapsed;
  try {
    localStorage.setItem(SIDEBAR_COLLAPSE_KEY, sidebarCollapsed ? '1' : '0');
  } catch {}
  syncSidebarCollapsedUI();
}

function enterModule(moduleName) {
  currentModule = moduleName;
  if (moduleName === 'home') {
    currentView = 'home';
  } else if (moduleName === 'manutencao') {
    currentView = 'manut_painel';
    lastActiveModule = 'manutencao';
  } else if (moduleName === 'gr') {
    currentView = 'gr_painel';
    lastActiveModule = 'gr';
  } else if (moduleName === 'compras') {
    currentView = 'compras_painel';
    lastActiveModule = 'compras';
  } else if (moduleName === 'mapa') {
    currentView = 'mapa_painel';
    lastActiveModule = 'mapa';
  } else {
    currentModule = 'frota';
    currentView = 'painel';
    lastActiveModule = 'frota';
  }
  subpanelsExpanded = false;
  searchTerm = '';
  statusFilter = 'todos';
  subpanelFilter = 'todos';
  categoryFilter = 'todos';
  closeAllCardMenus();
  if (window.innerWidth <= 820) closeMobileSidebar();
  renderAll();
}

function toggleSubpanelsMenu() {
  subpanelsExpanded = !subpanelsExpanded;
  syncSubpanelsMenuUI();
}

function syncSubpanelsMenuUI() {
  const configs = [
    { toggleId: 'subpanels-toggle', listId: 'subpanels-list', views: ['motoristas', 'cavalos', 'equipamentos'] },
    { toggleId: 'manut-subpanels-toggle', listId: 'manut-subpanels-list', views: ['manut_cavalos', 'manut_carretas'] },
    { toggleId: 'gr-subpanels-toggle', listId: 'gr-subpanels-list', views: ['gr_motoristas', 'gr_veiculos'] },
    { toggleId: 'compras-subpanels-toggle', listId: 'compras-subpanels-list', views: ['compras_fornecedores'] }
  ];
  configs.forEach(cfg => {
    const toggleBtn = document.getElementById(cfg.toggleId);
    const listEl = document.getElementById(cfg.listId);
    if (!toggleBtn || !listEl) return;
    const isSubpanelActive = cfg.views.includes(currentView);
    listEl.classList.toggle('hidden', !subpanelsExpanded);
    toggleBtn.classList.toggle('open', subpanelsExpanded);
    toggleBtn.classList.toggle('has-active', isSubpanelActive);
    toggleBtn.setAttribute('aria-expanded', subpanelsExpanded ? 'true' : 'false');
  });
}

function switchView(view) {
  if (view === 'home') {
    enterModule('home');
    return;
  }
  if (view.startsWith('manut_')) {
    currentModule = 'manutencao';
    lastActiveModule = 'manutencao';
  } else if (view.startsWith('gr_')) {
    currentModule = 'gr';
    lastActiveModule = 'gr';
  } else if (view.startsWith('compras_')) {
    currentModule = 'compras';
    lastActiveModule = 'compras';
  } else if (view.startsWith('mapa_')) {
    currentModule = 'mapa';
    lastActiveModule = 'mapa';
  } else if (view !== 'admin') {
    currentModule = 'frota';
    lastActiveModule = 'frota';
  }
  currentView = view;
  if (['motoristas', 'cavalos', 'equipamentos', 'manut_cavalos', 'manut_carretas', 'gr_motoristas', 'gr_veiculos', 'compras_fornecedores'].includes(view)) {
    subpanelsExpanded = true;
  }
  searchTerm = '';
  statusFilter = 'todos';
  subpanelFilter = 'todos';
  if (window.innerWidth <= 820) closeMobileSidebar();
  renderAll();
}

function isVisibleInPainelPrincipal(v) {
  return Boolean(v) && !(v.status === 'vazia' && v.manutencao);
}

function jumpToPanelCard(vehicleId) {
  const target = getVehicleById(vehicleId);
  if (target && !isVisibleInPainelPrincipal(target)) {
    showToast(`${target.categoria} ${target.placa} está em manutenção e fica oculto do Painel Principal.`);
    return;
  }
  currentModule = 'frota';
  lastActiveModule = 'frota';
  currentView = 'painel';
  searchTerm = '';
  categoryFilter = 'todos';
  statusFilter = 'todos';
  highlightedVehicleId = vehicleId;
  renderAll();
  setTimeout(() => {
    const card = document.getElementById(`card-${vehicleId}`);
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 80);
  setTimeout(() => {
    highlightedVehicleId = null;
    const card = document.getElementById(`card-${vehicleId}`);
    if (card) card.classList.remove('highlight');
  }, 3000);
}

function toggleMobileSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-backdrop').classList.toggle('hidden');
}

function closeMobileSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-backdrop').classList.add('hidden');
}

// Renderização Geral
function renderContentArea() {
  const isHome = currentModule === 'home' || currentView === 'home';
  const content = document.getElementById('content-area');
  if (!content) return;

  if (isHome) {
    content.innerHTML = renderHomeHub();
  } else if (currentView === 'painel') {
    content.innerHTML = renderPainelPrincipal();
  } else if (currentView === 'disponibilidade') {
    content.innerHTML = renderDisponibilidadeSection();
  } else if (currentView === 'motoristas') {
    content.innerHTML = renderSubpainelMotoristas();
  } else if (currentView === 'cavalos') {
    content.innerHTML = renderSubpainelCavalos();
  } else if (currentView === 'equipamentos') {
    content.innerHTML = renderSubpainelEquipamentos();
  } else if (currentView === 'solicitacoes_especiais') {
    content.innerHTML = renderSolicitacoesEspeciais();
  } else if (currentView === 'historico') {
    content.innerHTML = renderHistorico();
  } else if (currentView === 'admin') {
    content.innerHTML = renderAdminEmpresarial();
  } else if (currentView === 'manut_painel') {
    content.innerHTML = renderManutencaoPainel();
  } else if (currentView === 'manut_cavalos') {
    content.innerHTML = renderManutencaoSubpainel('cavalos');
  } else if (currentView === 'manut_carretas') {
    content.innerHTML = renderManutencaoSubpainel('carretas');
  } else if (currentView === 'manut_historico') {
    content.innerHTML = renderManutencaoHistorico();
  } else if (currentView === 'gr_painel') {
    content.innerHTML = renderGrPainel();
  } else if (currentView === 'gr_checklists') {
    content.innerHTML = renderGrChecklists();
  } else if (currentView === 'gr_motoristas') {
    content.innerHTML = renderGrMotoristas();
  } else if (currentView === 'gr_veiculos') {
    content.innerHTML = renderGrVeiculos();
  } else if (currentView === 'gr_historico') {
    content.innerHTML = renderGrHistorico();
  } else if (currentView === 'compras_painel') {
    content.innerHTML = renderComprasPainel();
  } else if (currentView === 'compras_ordens') {
    content.innerHTML = renderComprasOrdens();
  } else if (currentView === 'compras_fornecedores') {
    content.innerHTML = renderComprasFornecedores();
  } else if (currentView === 'compras_historico') {
    content.innerHTML = renderComprasHistorico();
  } else if (currentView === 'mapa_painel') {
    content.innerHTML = renderMapaPainel();
    setTimeout(() => afterMapaRender(), 20);
  } else if (currentView === 'mapa_frota') {
    content.innerHTML = renderMapaFrotaTabela();
  } else if (currentView === 'mapa_integracao') {
    content.innerHTML = renderMapaIntegracao();
  }
}

function renderAll() {
  clearTimeout(__searchDebounceTimer);
  const isHome = currentModule === 'home' || currentView === 'home';
  const appShell = document.getElementById('app-shell');
  const sidebar = document.getElementById('sidebar');
  const toolbarEl = document.getElementById('toolbar');
  const mobileBtn = document.getElementById('mobile-menu-btn');
  const homeBrand = document.getElementById('home-topbar-brand');
  const titleGroup = document.getElementById('topbar-title-group');
  const frotaNav = document.getElementById('nav-module-frota');
  const manutNav = document.getElementById('nav-module-manutencao');
  const grNav = document.getElementById('nav-module-gr');
  const comprasNav = document.getElementById('nav-module-compras');
  const mapaNav = document.getElementById('nav-module-mapa');

  const activeEl = document.activeElement;
  const keepSearchFocus = Boolean(activeEl && activeEl.classList && activeEl.classList.contains('search-input'));

  if (appShell) appShell.classList.toggle('is-home', isHome);
  if (sidebar) sidebar.classList.toggle('hidden', isHome);
  if (toolbarEl) toolbarEl.classList.toggle('hidden', isHome);
  if (mobileBtn) mobileBtn.classList.toggle('hidden', isHome);
  if (homeBrand) homeBrand.classList.toggle('hidden', !isHome);
  if (titleGroup) titleGroup.classList.toggle('hidden', isHome);
  if (frotaNav) frotaNav.classList.toggle('hidden', currentModule !== 'frota');
  if (manutNav) manutNav.classList.toggle('hidden', currentModule !== 'manutencao');
  if (grNav) grNav.classList.toggle('hidden', currentModule !== 'gr');
  if (comprasNav) comprasNav.classList.toggle('hidden', currentModule !== 'compras');
  if (mapaNav) mapaNav.classList.toggle('hidden', currentModule !== 'mapa');
  syncSidebarCollapsedUI();

  updateOperatorDisplay();
  updateSidebarBadges();
  if (!keepSearchFocus) {
    renderHeaderAndToolbar();
  }
  renderContentArea();
}

function getDisponiveisSnapshot() {
  return {
    motoristas: state.motoristas.filter(m => getEffectiveMotoristaStatus(m) === 'disponivel'),
    carretas: state.veiculosCarga.filter(v => v.categoria === 'Carreta' && v.status === 'vazia' && !v.manutencao && !getParentB1ForB2(v.id)),
    cavalos: state.cavalos.filter(c => getEffectiveCavaloStatus(c) === 'disponivel'),
    trucks: state.veiculosCarga.filter(v => MOTORIZED_CARGO_CATEGORIES.includes(v.categoria) && v.status === 'vazia' && !v.manutencao)
  };
}

function getTotalDisponiveis() {
  const s = getDisponiveisSnapshot();
  return s.motoristas.length + s.carretas.length + s.cavalos.length + s.trucks.length;
}

function updateSidebarBadges() {
  const motorizadosCount = state.cavalos.length + state.veiculosCarga.filter(v => MOTORIZED_CARGO_CATEGORIES.includes(v.categoria)).length;
  const carretasCount = state.veiculosCarga.filter(v => v.categoria === 'Carreta').length;
  const emp = getCurrentEmpresa();
  const companyUsers = emp ? platformState.usuarios.filter(u => isMaster() || u.empresaId === emp.id) : [];

  const painelVehiclesCount = state.veiculosCarga.filter(isVisibleInPainelPrincipal).length;
  document.getElementById('badge-painel').textContent = painelVehiclesCount;
  const dispBadge = document.getElementById('badge-disponibilidade');
  if (dispBadge) dispBadge.textContent = getTotalDisponiveis();
  document.getElementById('badge-motoristas').textContent = state.motoristas.length;

  const badgeCavalos = document.getElementById('badge-cavalos');
  const badgeCarretas = document.getElementById('badge-equipamentos');
  badgeCavalos.textContent = motorizadosCount;
  badgeCarretas.textContent = carretasCount;

  const solCounts = getFleetSolicitationCounts();
  const navCavItem = document.querySelector('#nav-module-frota .nav-item[data-view="cavalos"]');
  const navCarItem = document.querySelector('#nav-module-frota .nav-item[data-view="equipamentos"]');
  const subpanelsToggle = document.getElementById('subpanels-toggle');
  const subpanelsAlertBadge = document.getElementById('badge-subpanels-solicit');

  if (badgeCavalos) {
    badgeCavalos.classList.toggle('alert-red', solCounts.motorizados > 0);
    badgeCavalos.title = solCounts.motorizados > 0
      ? `${solCounts.motorizados} veículo(s) com manutenção solicitada lá dentro`
      : '';
  }
  if (navCavItem) {
    navCavItem.classList.toggle('has-maint-alert', solCounts.motorizados > 0);
  }

  if (badgeCarretas) {
    badgeCarretas.classList.toggle('alert-red', solCounts.carretas > 0);
    badgeCarretas.title = solCounts.carretas > 0
      ? `${solCounts.carretas} carreta(s) com manutenção solicitada lá dentro`
      : '';
  }
  if (navCarItem) {
    navCarItem.classList.toggle('has-maint-alert', solCounts.carretas > 0);
  }

  if (subpanelsToggle) {
    subpanelsToggle.classList.toggle('has-maint-alert', solCounts.total > 0);
    subpanelsToggle.title = solCounts.total > 0
      ? `${solCounts.total} veículo(s) com solicitação de manutenção aguardando envio nos sub-painéis`
      : '';
  }
  if (subpanelsAlertBadge) {
    subpanelsAlertBadge.textContent = solCounts.total;
    subpanelsAlertBadge.classList.toggle('hidden', solCounts.total <= 0);
  }

  const sePendentes = (state.solicitacoesEspeciais || []).filter(se => se.status === 'pendente').length;
  const seBadge = document.getElementById('badge-solicitacoes-especiais');
  if (seBadge) {
    seBadge.textContent = sePendentes;
    seBadge.classList.toggle('alert-red', sePendentes > 0);
  }
  document.getElementById('badge-historico').textContent = (state.historico || []).length;
  const adminBadge = document.getElementById('badge-admin');
  if (adminBadge) adminBadge.textContent = companyUsers.length;

  const maintCounts = getMaintenanceDashboardCounts();
  const mPainelBadge = document.getElementById('badge-manut-painel');
  const mCavBadge = document.getElementById('badge-manut-cavalos');
  const mCarBadge = document.getElementById('badge-manut-carretas');
  const mHistBadge = document.getElementById('badge-manut-historico');
  if (mPainelBadge) mPainelBadge.textContent = maintCounts.naOficina;
  if (mCavBadge) mCavBadge.textContent = motorizadosCount;
  if (mCarBadge) mCarBadge.textContent = carretasCount;
  if (mHistBadge) mHistBadge.textContent = maintCounts.historicoTotal;

  const grStats = getGrDashboardStats();
  const grPainelBadge = document.getElementById('badge-gr-painel');
  const grChkBadge = document.getElementById('badge-gr-checklists');
  const grMotBadge = document.getElementById('badge-gr-motoristas');
  const grVehBadge = document.getElementById('badge-gr-veiculos');
  const grHistBadge = document.getElementById('badge-gr-historico');
  const grSubToggle = document.getElementById('gr-subpanels-toggle');
  const grSubAlertBadge = document.getElementById('badge-gr-subpanels-alert');
  const grNavMotItem = document.querySelector('#nav-module-gr .nav-item[data-view="gr_motoristas"]');
  const grNavVehItem = document.querySelector('#nav-module-gr .nav-item[data-view="gr_veiculos"]');

  const vehAlerts = grStats.painelVeh;
  const drvAlerts = grStats.painelDrv;
  if (grPainelBadge) {
    grPainelBadge.textContent = grStats.painelTotal;
    grPainelBadge.classList.toggle('alert-red', grStats.totalBloq > 0);
  }
  if (grChkBadge) {
    grChkBadge.textContent = grStats.chkPendentes + grStats.chkSem;
    grChkBadge.classList.toggle('alert-red', (grStats.chkPendentes + grStats.chkSem) > 0);
  }
  if (grMotBadge) {
    grMotBadge.textContent = state.motoristas.length;
    grMotBadge.classList.toggle('alert-red', grStats.driversBloq > 0);
  }
  if (grNavMotItem) grNavMotItem.classList.toggle('has-maint-alert', grStats.driversBloq > 0);
  if (grVehBadge) {
    grVehBadge.textContent = grStats.totalUnits;
    grVehBadge.classList.toggle('alert-red', grStats.vehBloq > 0);
  }
  if (grNavVehItem) grNavVehItem.classList.toggle('has-maint-alert', grStats.vehBloq > 0);
  if (grHistBadge) grHistBadge.textContent = (state.grHistorico || []).length;
  const totalFichaAlerts = drvAlerts + vehAlerts;
  if (grSubToggle) grSubToggle.classList.toggle('has-maint-alert', totalFichaAlerts > 0);
  if (grSubAlertBadge) {
    grSubAlertBadge.textContent = totalFichaAlerts;
    grSubAlertBadge.classList.toggle('hidden', totalFichaAlerts <= 0);
  }

  const cmpStats = getComprasDashboardStats();
  const cmpPainelBadge = document.getElementById('badge-compras-painel');
  const cmpOrdensBadge = document.getElementById('badge-compras-ordens');
  const cmpFornBadge = document.getElementById('badge-compras-fornecedores');
  const cmpHistBadge = document.getElementById('badge-compras-historico');
  if (cmpPainelBadge) {
    cmpPainelBadge.textContent = cmpStats.ativas;
    cmpPainelBadge.classList.toggle('alert-red', cmpStats.veiculosParados > 0 || cmpStats.atrasadas > 0);
  }
  if (cmpOrdensBadge) cmpOrdensBadge.textContent = cmpStats.total;
  if (cmpFornBadge) cmpFornBadge.textContent = (state.fornecedores || []).length;
  if (cmpHistBadge) cmpHistBadge.textContent = (state.comprasHistorico || []).length;

  const mapaStats = getMapaTelemetryStats();
  const mapaPainelBadge = document.getElementById('badge-mapa-painel');
  const mapaFrotaBadge = document.getElementById('badge-mapa-frota');
  const mapaIntegBadge = document.getElementById('badge-mapa-integracao');
  if (mapaPainelBadge) {
    mapaPainelBadge.textContent = mapaStats.emMovimento;
    mapaPainelBadge.classList.toggle('alert-red', mapaStats.semSinal > 0);
  }
  if (mapaFrotaBadge) mapaFrotaBadge.textContent = mapaStats.total;
  if (mapaIntegBadge) mapaIntegBadge.textContent = state.rastreamentoConfig?.modo === 'simulador' ? 'SIM' : 'API';

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === currentView);
  });
  syncSubpanelsMenuUI();
}

function renderHeaderAndToolbar() {
  const titleEl = document.getElementById('page-title');
  const subEl = document.getElementById('page-subtitle');
  const actionsEl = document.getElementById('topbar-actions');
  const toolbarEl = document.getElementById('toolbar');

  if (currentModule === 'home' || currentView === 'home') {
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = '';
    return;
  }

  if (currentView === 'painel') {
    const painelVehicles = state.veiculosCarga.filter(isVisibleInPainelPrincipal);
    titleEl.textContent = 'Painel Principal — Operação de Frota';
    subEl.textContent = 'Baús vazios, carregados e em viagem ativos (em manutenção ficam no módulo Manutenção)';
    const kbCount = getKanbanyAllocatedDemands().length;
    actionsEl.innerHTML = `
      <button class="btn btn-outline" onclick="openModal('kanbany_bridge')" title="Demandas integradas com o Kanbany">Kanbany (${kbCount})</button>
      <button class="btn btn-outline" onclick="openModal('novo_veiculo')">+ Novo Veículo</button>
      <button class="btn btn-primary" onclick="openModal('carregar_rapido')">+ Carregar Veículo</button>
    `;

    const vazias = painelVehicles.filter(v => v.status === 'vazia').length;
    const carregadas = painelVehicles.filter(v => v.status === 'carregada').length;
    const emViagem = painelVehicles.filter(v => v.status === 'em_viagem').length;
    const comSolicitacao = painelVehicles.filter(v => getCardPendingSolicitations(v).length > 0).length;

    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${statusFilter === 'todos' ? 'active' : ''}" onclick="setStatusFilter('todos')">
          <span>Todos (${painelVehicles.length})</span>
        </button>
        <button class="kpi-pill ${statusFilter === 'vazia' ? 'active' : ''}" onclick="setStatusFilter('vazia')">
          <span class="dot dot-green"></span>
          <span>${vazias} Vazias</span>
        </button>
        <button class="kpi-pill ${statusFilter === 'carregada' ? 'active' : ''}" onclick="setStatusFilter('carregada')">
          <span class="dot dot-blue"></span>
          <span>${carregadas} Carregadas</span>
        </button>
        <button class="kpi-pill ${statusFilter === 'em_viagem' ? 'active' : ''}" onclick="setStatusFilter('em_viagem')">
          <span class="dot dot-purple"></span>
          <span>${emViagem} Em Viagem</span>
        </button>
        ${comSolicitacao > 0 ? `
          <button class="kpi-pill alert-red ${statusFilter === 'solicitada_manut' ? 'active' : ''}" onclick="setStatusFilter('solicitada_manut')">
            <span class="dot dot-red"></span>
            <span>Solicit. Manut. (${comSolicitacao})</span>
          </button>
        ` : ''}
      </div>
      <div class="filter-group">
        <select class="select-filter" onchange="setCategoryFilter(this.value)">
          <option value="todos" ${categoryFilter === 'todos' ? 'selected' : ''}>Tipo: Todos</option>
          <option value="Carreta" ${categoryFilter === 'Carreta' ? 'selected' : ''}>Carreta</option>
          <option value="Truck" ${categoryFilter === 'Truck' ? 'selected' : ''}>Truck</option>
          <option value="3/4" ${categoryFilter === '3/4' ? 'selected' : ''}>3/4</option>
          <option value="Fiorino" ${categoryFilter === 'Fiorino' ? 'selected' : ''}>Fiorino</option>
        </select>
        <input class="search-input" type="search" placeholder="Buscar placa, carga, local ou motorista..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'disponibilidade') {
    const snap = getDisponiveisSnapshot();

    titleEl.textContent = 'Painel de Disponibilidade';
    subEl.textContent = 'Recursos livres agora em 4 colunas (Motoristas, Carretas, Cavalos e Truck / 3/4 / Fiorino)';
    actionsEl.innerHTML = `
      <button class="btn btn-primary" onclick="openModal('carregar_rapido')">+ Carregar Veículo</button>
    `;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <span class="kpi-pill"><span class="dot dot-green"></span> ${snap.motoristas.length} Motoristas</span>
        <span class="kpi-pill"><span class="dot dot-green"></span> ${snap.carretas.length} Carretas</span>
        <span class="kpi-pill"><span class="dot dot-green"></span> ${snap.cavalos.length} Cavalos</span>
        <span class="kpi-pill"><span class="dot dot-green"></span> ${snap.trucks.length} Truck / 3/4 / Fiorino</span>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Filtrar disponíveis por nome, placa ou local..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'motoristas') {
    titleEl.textContent = 'Sub-painel — Motoristas';
    subEl.textContent = 'Status da equipe com informações linkadas automaticamente ao Painel Principal';
    actionsEl.innerHTML = `
      <button class="btn btn-primary" onclick="openModal('novo_motorista')">+ Cadastrar Motorista</button>
    `;
    const counts = {
      todos: state.motoristas.length,
      disponivel: state.motoristas.filter(m => getEffectiveMotoristaStatus(m) === 'disponivel').length,
      em_viagem: state.motoristas.filter(m => ['em_viagem', 'carregado'].includes(getEffectiveMotoristaStatus(m))).length,
      folga: state.motoristas.filter(m => getEffectiveMotoristaStatus(m) === 'folga').length,
      ferias: state.motoristas.filter(m => getEffectiveMotoristaStatus(m) === 'ferias').length
    };
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${counts.todos})</button>
        <button class="kpi-pill ${subpanelFilter === 'disponivel' ? 'active' : ''}" onclick="setSubpanelFilter('disponivel')"><span class="dot dot-green"></span> Disponível (${counts.disponivel})</button>
        <button class="kpi-pill ${subpanelFilter === 'em_viagem' ? 'active' : ''}" onclick="setSubpanelFilter('em_viagem')"><span class="dot dot-purple"></span> Em Viagem / Carregado (${counts.em_viagem})</button>
        <button class="kpi-pill ${subpanelFilter === 'folga' ? 'active' : ''}" onclick="setSubpanelFilter('folga')"><span class="dot dot-amber"></span> Folga (${counts.folga})</button>
        <button class="kpi-pill ${subpanelFilter === 'ferias' ? 'active' : ''}" onclick="setSubpanelFilter('ferias')"><span class="dot dot-cyan"></span> Férias (${counts.ferias})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar motorista ou carga..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'cavalos') {
    const trucks = state.veiculosCarga.filter(v => v.categoria === 'Truck');
    const tresQuartos = state.veiculosCarga.filter(v => v.categoria === '3/4');
    const fiorinos = state.veiculosCarga.filter(v => v.categoria === 'Fiorino');
    const totalMotorizados = state.cavalos.length + trucks.length + tresQuartos.length + fiorinos.length;
    const manutMotorizados = state.cavalos.filter(c => c.status === 'manutencao').length
      + [...trucks, ...tresQuartos, ...fiorinos].filter(v => v.status === 'vazia' && v.manutencao).length;
    const solCounts = getFleetSolicitationCounts();

    titleEl.textContent = 'Sub-painel — Cavalos, Trucks, 3/4 e Fiorino';
    subEl.textContent = 'Veículos motorizados disponíveis, carregados, em viagem ou em manutenção';
    actionsEl.innerHTML = `
      <button class="btn btn-primary" onclick="openModal('novo_cavalo')">+ Cadastrar Cavalo / Motorizado</button>
    `;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${totalMotorizados})</button>
        <button class="kpi-pill ${subpanelFilter === 'Cavalo' ? 'active' : ''}" onclick="setSubpanelFilter('Cavalo')">${solCounts.cavalos > 0 ? '<span class="dot dot-red"></span> ' : ''}Cavalos (${state.cavalos.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'Truck' ? 'active' : ''}" onclick="setSubpanelFilter('Truck')">${solCounts.trucks > 0 ? '<span class="dot dot-red"></span> ' : ''}Trucks (${trucks.length})</button>
        <button class="kpi-pill ${subpanelFilter === '3/4' ? 'active' : ''}" onclick="setSubpanelFilter('3/4')">${solCounts.tresQuartos > 0 ? '<span class="dot dot-red"></span> ' : ''}3/4 (${tresQuartos.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'Fiorino' ? 'active' : ''}" onclick="setSubpanelFilter('Fiorino')">${solCounts.fiorinos > 0 ? '<span class="dot dot-red"></span> ' : ''}Fiorino (${fiorinos.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'manutencao' ? 'active' : ''}" onclick="setSubpanelFilter('manutencao')"><span class="dot dot-amber"></span> Manutenção (${manutMotorizados})</button>
        ${solCounts.motorizados > 0 ? `<button class="kpi-pill alert-red ${subpanelFilter === 'solicitada' ? 'active' : ''}" onclick="setSubpanelFilter('solicitada')"><span class="dot dot-red"></span> Solicit. Manut. (${solCounts.motorizados})</button>` : ''}
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, modelo ou carga..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'solicitacoes_especiais') {
    const seList = state.solicitacoesEspeciais || [];
    const pendCount = seList.filter(x => x.status === 'pendente').length;
    const aprovCount = seList.filter(x => x.status === 'aprovada').length;
    const recCount = seList.filter(x => x.status === 'recusada' || x.status === 'cancelada').length;

    titleEl.textContent = 'Solicitação Especial — Convocação (Folga / Férias)';
    subEl.textContent = 'Pedidos operacionais para convocar motoristas em folga ou férias — aprovação exclusiva da Gestão';
    actionsEl.innerHTML = `
      <button class="btn btn-outline" onclick="exportCsvReport('solicitacoes_especiais')">${icon('download', 14)} Exportar CSV</button>
      ${canEditSector('frota') ? `<button class="btn btn-primary" onclick="openModal('nova_solicitacao_especial')">+ Nova Solicitação Especial</button>` : ''}
    `;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todas (${seList.length})</button>
        <button class="kpi-pill ${pendCount > 0 ? 'alert-red ' : ''}${subpanelFilter === 'pendente' ? 'active' : ''}" onclick="setSubpanelFilter('pendente')"><span class="dot dot-amber"></span> Aguardando Gestão (${pendCount})</button>
        <button class="kpi-pill ${subpanelFilter === 'aprovada' ? 'active' : ''}" onclick="setSubpanelFilter('aprovada')"><span class="dot dot-green"></span> Aprovadas (${aprovCount})</button>
        <button class="kpi-pill ${subpanelFilter === 'recusada' ? 'active' : ''}" onclick="setSubpanelFilter('recusada')"><span class="dot dot-red"></span> Recusadas / Cancel. (${recCount})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar motorista, número, motivo ou login..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'historico') {
    const hist = state.historico || [];
    const folgasCount = hist.filter(h => h.tipo === 'folga' || h.tipo === 'ferias').length;
    const cargasCount = hist.filter(h => h.tipo !== 'folga' && h.tipo !== 'ferias').length;

    titleEl.textContent = 'Histórico de Movimentações, Folgas e Férias';
    subEl.textContent = 'Registro completo de folgas, férias, convocações especiais aprovadas, descargas e operações';
    actionsEl.innerHTML = `<button class="btn btn-outline" onclick="exportCsvReport('historico_frota')">${icon('download', 14)} Exportar CSV</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${hist.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'folga' ? 'active' : ''}" onclick="setSubpanelFilter('folga')"><span class="dot dot-amber"></span> Folgas / Férias (${folgasCount})</button>
        <button class="kpi-pill ${subpanelFilter === 'operacao' ? 'active' : ''}" onclick="setSubpanelFilter('operacao')"><span class="dot dot-blue"></span> Operações / Especiais (${cargasCount})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar motorista, login, placa ou local..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'admin') {
    const emp = getCurrentEmpresa();
    const visibleUsers = platformState.usuarios.filter(u => isMaster() || u.empresaId === emp?.id);
    const activeTab = subpanelFilter === 'empresas' && isMaster()
      ? 'empresas'
      : (['empresa', 'permissoes'].includes(subpanelFilter) ? subpanelFilter : 'logins');

    titleEl.textContent = 'Administração Empresarial';
    subEl.textContent = isMaster()
      ? `Gerencie equipe, empresas da plataforma e permissões — ${emp?.nome || 'FrotaControl'}`
      : `Gerencie logins, dados da empresa e permissões — ${emp?.nome || ''}`;
    actionsEl.innerHTML = `
      <button class="btn btn-outline" onclick="returnFromAdmin()">Voltar ao Painel</button>
      ${isMaster() ? `<button class="btn btn-outline" onclick="openModal('nova_empresa')">+ Nova Empresa</button>` : ''}
      <button class="btn btn-primary" onclick="openModal('novo_login')">+ Novo Login</button>
    `;
    toolbarEl.innerHTML = `
      <div class="admin-tabs-bar">
        <button class="admin-tab-btn ${activeTab === 'logins' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">
          Equipe / Logins <span class="admin-tab-count">${visibleUsers.length}</span>
        </button>
        <button class="admin-tab-btn ${activeTab === 'empresa' ? 'active' : ''}" onclick="setSubpanelFilter('empresa')">
          Empresa & Dados
        </button>
        ${isMaster() ? `
          <button class="admin-tab-btn ${activeTab === 'empresas' ? 'active' : ''}" onclick="setSubpanelFilter('empresas')">
            Empresas <span class="admin-tab-count">${platformState.empresas.length}</span>
          </button>
        ` : ''}
        <button class="admin-tab-btn ${activeTab === 'permissoes' ? 'active' : ''}" onclick="setSubpanelFilter('permissoes')">
          Permissões
        </button>
      </div>
      ${(activeTab === 'logins' || activeTab === 'empresas') ? `
        <div class="filter-group">
          <input class="search-input" type="search" placeholder="${activeTab === 'empresas' ? 'Buscar empresa ou CNPJ...' : 'Buscar nome, login ou empresa...'}"
                 value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
        </div>
      ` : ''}
    `;
    return;
  }

  if (currentView === 'manut_painel') {
    const activeEntries = getAllMaintenanceEntries().filter(e => e.inMaintenance);
    const cavCount = activeEntries.filter(e => e.categoria === 'Cavalo').length;
    const motCount = activeEntries.filter(e => MOTORIZED_CARGO_CATEGORIES.includes(e.categoria)).length;
    const carCount = activeEntries.filter(e => e.categoria === 'Carreta').length;

    titleEl.textContent = 'Painel Principal — Veículos em Manutenção';
    subEl.textContent = 'Todos os veículos na oficina no momento, dias parados e tempo de espera após solicitação';
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${activeEntries.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'Cavalo' ? 'active' : ''}" onclick="setSubpanelFilter('Cavalo')">Cavalos (${cavCount})</button>
        <button class="kpi-pill ${subpanelFilter === 'motorizados' ? 'active' : ''}" onclick="setSubpanelFilter('motorizados')">Truck / 3/4 / Fiorino (${motCount})</button>
        <button class="kpi-pill ${subpanelFilter === 'Carreta' ? 'active' : ''}" onclick="setSubpanelFilter('Carreta')">Carretas (${carCount})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, motivo ou solicitante..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'manut_cavalos' || currentView === 'manut_carretas') {
    const isCarretas = currentView === 'manut_carretas';
    const entries = getAllMaintenanceEntries().filter(e => isCarretas
      ? e.categoria === 'Carreta'
      : ['Cavalo', ...MOTORIZED_CARGO_CATEGORIES].includes(e.categoria));
    const aguardando = entries.filter(e => !e.inMaintenance && Boolean(e.solicitacao)).length;
    const sem30 = entries.filter(e => {
      const info = getDaysWithoutMaintenanceInfo(e.unit);
      return info.days !== null && info.days >= 30;
    }).length;
    const oficina = entries.filter(e => e.inMaintenance).length;

    titleEl.textContent = isCarretas ? 'Manutenção — Carretas' : 'Manutenção — Cavalos, Trucks, 3/4 e Fiorino';
    subEl.textContent = 'Visualização sem edição operacional • Atualize vencimento do Doc ou crie solicitação de manutenção';
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${entries.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'solicitada' ? 'active' : ''}" onclick="setSubpanelFilter('solicitada')"><span class="dot dot-amber"></span> Aguard. Programação (${aguardando})</button>
        <button class="kpi-pill ${subpanelFilter === 'sem_30' ? 'active' : ''}" onclick="setSubpanelFilter('sem_30')"><span class="dot dot-red"></span> Sem Manut. +30d (${sem30})</button>
        <button class="kpi-pill ${subpanelFilter === 'na_oficina' ? 'active' : ''}" onclick="setSubpanelFilter('na_oficina')"><span class="dot dot-blue"></span> Na Oficina (${oficina})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, modelo ou status..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'manut_historico') {
    const records = getAllMaintenanceRecords();
    const emOficina = records.filter(r => r.estado === 'oficina').length;
    const aguardando = records.filter(r => r.estado === 'aguardando').length;
    const concluidas = records.filter(r => r.estado === 'concluida').length;

    titleEl.textContent = 'Histórico de Manutenções';
    subEl.textContent = 'Solicitações pendentes, veículos em oficina e manutenções concluídas com tempo de resposta da Programação';
    actionsEl.innerHTML = `<button class="btn btn-outline" onclick="exportCsvReport('historico_manutencao')">${icon('download', 14)} Exportar CSV</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${records.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'oficina' ? 'active' : ''}" onclick="setSubpanelFilter('oficina')"><span class="dot dot-amber"></span> Na Oficina (${emOficina})</button>
        <button class="kpi-pill ${subpanelFilter === 'aguardando' ? 'active' : ''}" onclick="setSubpanelFilter('aguardando')"><span class="dot dot-blue"></span> Aguard. Programação (${aguardando})</button>
        <button class="kpi-pill ${subpanelFilter === 'concluida' ? 'active' : ''}" onclick="setSubpanelFilter('concluida')"><span class="dot dot-green"></span> Concluídas (${concluidas})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa ou motivo..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'gr_painel') {
    const grStats = getGrDashboardStats();

    titleEl.textContent = 'Gerenciamento de Risco — Painel Principal';
    subEl.textContent = 'Somente veículos e motoristas com checklist ou ficha pendente de aprovação GR';
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Pendentes (${grStats.painelTotal})</button>
        <button class="kpi-pill ${subpanelFilter === 'veiculos' ? 'active' : ''}" onclick="setSubpanelFilter('veiculos')"><span class="dot dot-purple"></span> Veículos (${grStats.painelVeh})</button>
        <button class="kpi-pill ${subpanelFilter === 'motoristas' ? 'active' : ''}" onclick="setSubpanelFilter('motoristas')"><span class="dot dot-amber"></span> Motoristas (${grStats.painelDrv})</button>
        <button class="kpi-pill alert-red ${subpanelFilter === 'bloqueado' ? 'active' : ''}" onclick="setSubpanelFilter('bloqueado')"><span class="dot dot-red"></span> Bloqueados (${grStats.totalBloq})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, motorista, pendência..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'gr_checklists') {
    const grStats = getGrDashboardStats();
    titleEl.textContent = 'Gerenciamento de Risco — Checklists';
    subEl.textContent = 'Inspeção de sinal, travas, isca, atuadores e validade por veículo';
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${grStats.totalUnits})</button>
        <button class="kpi-pill ${subpanelFilter === 'pendente' ? 'active' : ''}" onclick="setSubpanelFilter('pendente')"><span class="dot dot-amber"></span> Pendentes / Vencidos (${grStats.chkPendentes + grStats.chkSem})</button>
        <button class="kpi-pill ${subpanelFilter === 'em_dia' ? 'active' : ''}" onclick="setSubpanelFilter('em_dia')"><span class="dot dot-green"></span> Em Dia (${grStats.chkEmDia})</button>
        <button class="kpi-pill ${subpanelFilter === 'Cavalo' ? 'active' : ''}" onclick="setSubpanelFilter('Cavalo')">Cavalos</button>
        <button class="kpi-pill ${subpanelFilter === 'motorizados' ? 'active' : ''}" onclick="setSubpanelFilter('motorizados')">Truck / 3/4 / Fiorino</button>
        <button class="kpi-pill ${subpanelFilter === 'Carreta' ? 'active' : ''}" onclick="setSubpanelFilter('Carreta')">Carretas</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, item ou rastreador..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'gr_motoristas') {
    const grStats = getGrDashboardStats();
    titleEl.textContent = 'GR — Ficha dos Motoristas';
    subEl.textContent = 'Cadastro na gerenciadora, validade de pesquisa, CNH, toxicológico e cursos';
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${state.motoristas.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'apto' ? 'active' : ''}" onclick="setSubpanelFilter('apto')"><span class="dot dot-green"></span> Aptos (${grStats.driversAptos})</button>
        <button class="kpi-pill ${subpanelFilter === 'pendente' ? 'active' : ''}" onclick="setSubpanelFilter('pendente')"><span class="dot dot-amber"></span> Pendências (${grStats.driversPend})</button>
        <button class="kpi-pill alert-red ${subpanelFilter === 'bloqueado' ? 'active' : ''}" onclick="setSubpanelFilter('bloqueado')"><span class="dot dot-red"></span> Bloqueados (${grStats.driversBloq})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar nome, CPF, gerenciadora ou protocolo..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'gr_veiculos') {
    const grStats = getGrDashboardStats();
    titleEl.textContent = 'GR — Ficha dos Veículos e Carretas';
    subEl.textContent = 'Tecnologias embarcadas, rastreadores, isca, sinal e documentação ANTT';
    actionsEl.innerHTML = '';
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${grStats.totalUnits})</button>
        <button class="kpi-pill ${subpanelFilter === 'apto' ? 'active' : ''}" onclick="setSubpanelFilter('apto')"><span class="dot dot-green"></span> Aptos (${grStats.vehAptos})</button>
        <button class="kpi-pill ${subpanelFilter === 'pendente' ? 'active' : ''}" onclick="setSubpanelFilter('pendente')"><span class="dot dot-amber"></span> Pendências (${grStats.vehPend})</button>
        <button class="kpi-pill alert-red ${subpanelFilter === 'bloqueado' ? 'active' : ''}" onclick="setSubpanelFilter('bloqueado')"><span class="dot dot-red"></span> Bloqueados (${grStats.vehBloq})</button>
        <button class="kpi-pill ${subpanelFilter === 'sem_sinal' ? 'active' : ''}" onclick="setSubpanelFilter('sem_sinal')"><span class="dot dot-red"></span> Alerta Sinal (${grStats.sinalAlerta})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, rastreador, ANTT ou tecnologia..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'gr_historico') {
    const logs = state.grHistorico || [];
    titleEl.textContent = 'GR — Histórico de Inspeções e Risco';
    subEl.textContent = 'Auditorias de checklist, atualizações de ficha, bloqueios e ocorrências GR';
    actionsEl.innerHTML = `<button class="btn btn-outline" onclick="exportCsvReport('historico_gr')">${icon('download', 14)} Exportar CSV</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${logs.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'checklist' ? 'active' : ''}" onclick="setSubpanelFilter('checklist')"><span class="dot dot-blue"></span> Checklists (${logs.filter(l => l.tipo === 'checklist').length})</button>
        <button class="kpi-pill ${subpanelFilter === 'ficha' ? 'active' : ''}" onclick="setSubpanelFilter('ficha')"><span class="dot dot-purple"></span> Fichas (${logs.filter(l => l.tipo === 'ficha_motorista' || l.tipo === 'ficha_veiculo').length})</button>
        <button class="kpi-pill ${subpanelFilter === 'ocorrencia' ? 'active' : ''}" onclick="setSubpanelFilter('ocorrencia')"><span class="dot dot-red"></span> Ocorrências (${logs.filter(l => l.tipo === 'ocorrencia').length})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, motorista, resumo ou usuário..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'compras_painel') {
    const s = getComprasDashboardStats();
    titleEl.textContent = 'Compras & Suprimentos — Painel Principal';
    subEl.textContent = 'Solicitações ativas da manutenção, cotações, emissão de OC e entregas na oficina';
    actionsEl.innerHTML = `<button class="btn btn-primary" onclick="openModal('solicitar_compra')">+ Nova Solicitação</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Em Aberto (${s.ativas})</button>
        <button class="kpi-pill alert-red ${subpanelFilter === 'parado' ? 'active' : ''}" onclick="setSubpanelFilter('parado')"><span class="dot dot-red"></span> Veículo Parado (${s.veiculosParados})</button>
        <button class="kpi-pill ${subpanelFilter === 'solicitada' ? 'active' : ''}" onclick="setSubpanelFilter('solicitada')"><span class="dot dot-amber"></span> Solicitadas (${s.solicitadas})</button>
        <button class="kpi-pill ${subpanelFilter === 'cotacao' ? 'active' : ''}" onclick="setSubpanelFilter('cotacao')"><span class="dot dot-blue"></span> Em Cotação (${s.cotacoes})</button>
        <button class="kpi-pill ${subpanelFilter === 'aprovada' ? 'active' : ''}" onclick="setSubpanelFilter('aprovada')"><span class="dot dot-purple"></span> OC Aprovada (${s.aprovadas})</button>
        <button class="kpi-pill ${subpanelFilter === 'transito' ? 'active' : ''}" onclick="setSubpanelFilter('transito')"><span class="dot dot-teal"></span> Em Trânsito (${s.transito})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar OC, peça, placa ou fornecedor..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'compras_ordens') {
    const s = getComprasDashboardStats();
    titleEl.textContent = 'Compras — Ordens de Compra & Cotações';
    subEl.textContent = 'Histórico completo de requisições ativas, entregues na oficina e canceladas';
    actionsEl.innerHTML = `<button class="btn btn-primary" onclick="openModal('solicitar_compra')">+ Nova Solicitação</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todas (${s.total})</button>
        <button class="kpi-pill ${subpanelFilter === 'ativas' ? 'active' : ''}" onclick="setSubpanelFilter('ativas')"><span class="dot dot-amber"></span> Ativas (${s.ativas})</button>
        <button class="kpi-pill ${subpanelFilter === 'entregue' ? 'active' : ''}" onclick="setSubpanelFilter('entregue')"><span class="dot dot-green"></span> Entregues (${s.entregues})</button>
        <button class="kpi-pill ${subpanelFilter === 'cancelada' ? 'active' : ''}" onclick="setSubpanelFilter('cancelada')">Canceladas (${s.canceladas})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar OC, peça, NF, placa ou fornecedor..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'compras_fornecedores') {
    const list = state.fornecedores || [];
    titleEl.textContent = 'Compras — Fornecedores & Parceiros';
    subEl.textContent = 'Base de autopeças, prazos médios de entrega e volume comprado por fornecedor';
    actionsEl.innerHTML = `<button class="btn btn-primary" onclick="openModal('novo_fornecedor')">+ Cadastrar Fornecedor</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill active" onclick="setSubpanelFilter('todos')">Cadastrados (${list.length})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar fornecedor, CNPJ, categoria ou contato..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'compras_historico') {
    const logs = state.comprasHistorico || [];
    titleEl.textContent = 'Compras — Histórico & Custos por Placa';
    subEl.textContent = 'Rastreabilidade completa de cotações, emissões de OC, NFs e investimento por veículo';
    actionsEl.innerHTML = `<button class="btn btn-outline" onclick="exportCsvReport('historico_compras')">${icon('download', 14)} Exportar CSV</button>`;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${logs.length})</button>
        <button class="kpi-pill ${subpanelFilter === 'entrega' ? 'active' : ''}" onclick="setSubpanelFilter('entrega')"><span class="dot dot-green"></span> Entregas (${logs.filter(l => l.tipo === 'entrega').length})</button>
        <button class="kpi-pill ${subpanelFilter === 'aprovacao' ? 'active' : ''}" onclick="setSubpanelFilter('aprovacao')"><span class="dot dot-purple"></span> Aprovações OC (${logs.filter(l => l.tipo === 'aprovacao').length})</button>
        <button class="kpi-pill ${subpanelFilter === 'solicitacao' ? 'active' : ''}" onclick="setSubpanelFilter('solicitacao')"><span class="dot dot-amber"></span> Solicitações (${logs.filter(l => l.tipo === 'solicitacao').length})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar OC, placa, fornecedor ou NF..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'mapa_painel') {
    const s = getMapaTelemetryStats();
    const cfg = getRastreamentoConfig();
    titleEl.textContent = 'Mapa & Rastreamento Ao Vivo';
    subEl.textContent = `Posição real / simulada por tipo de veículo • Modo: ${cfg.modo === 'simulador' ? 'Simulador de Rota' : (cfg.modo === 'webhook_local' ? 'Webhook Local' : 'Conexão API de Testes')}`;
    actionsEl.innerHTML = `
      <button class="btn btn-outline" onclick="toggleMapaVisualMode()">${cfg.mapaEngine === 'osm' ? '🗺️ Voltar ao Mapa Vetorial' : '🌎 Mapa Real (Ruas)'}</button>
      <button class="btn btn-outline" onclick="toggleTelemetrySimulator()">${cfg.simuladorAtivo ? '⏸ Pausar Simulador' : '▶ Ativar Simulador'}</button>
      <button class="btn btn-outline" onclick="stepTelemetrySimulation(true)">${icon('refresh', 14)} Avançar Rotas</button>
      <button class="btn btn-primary" onclick="switchView('mapa_integracao')">${icon('plug', 14)} Configurar API</button>
    `;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Frota (${s.total})</button>
        <button class="kpi-pill ${subpanelFilter === 'em_movimento' ? 'active' : ''}" onclick="setSubpanelFilter('em_movimento')"><span class="dot dot-purple"></span> Em Movimento (${s.emMovimento})</button>
        <button class="kpi-pill ${subpanelFilter === 'carregada' ? 'active' : ''}" onclick="setSubpanelFilter('carregada')"><span class="dot dot-blue"></span> Carregadas (${s.carregadas})</button>
        <button class="kpi-pill ${subpanelFilter === 'vazia' ? 'active' : ''}" onclick="setSubpanelFilter('vazia')"><span class="dot dot-green"></span> Disponíveis (${s.vazias})</button>
        <button class="kpi-pill ${subpanelFilter === 'manutencao' ? 'active' : ''}" onclick="setSubpanelFilter('manutencao')"><span class="dot dot-amber"></span> Oficina (${s.manutencao})</button>
        ${s.semSinal > 0 ? `<button class="kpi-pill alert-red ${subpanelFilter === 'alerta_sinal' ? 'active' : ''}" onclick="setSubpanelFilter('alerta_sinal')"><span class="dot dot-red"></span> Alerta GPS (${s.semSinal})</button>` : ''}
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, rastreador, motorista ou cidade..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'mapa_frota') {
    const s = getMapaTelemetryStats();
    titleEl.textContent = 'Telemetria GPS — Tabela de Posições';
    subEl.textContent = 'Coordenadas lat/lng, velocidade, ignição, temperatura térmica e vínculo com ID do Rastreador';
    actionsEl.innerHTML = `
      <button class="btn btn-outline" onclick="exportCsvReport('telemetria_gps')">${icon('download', 14)} Exportar CSV</button>
      <button class="btn btn-primary" onclick="stepTelemetrySimulation(true)">${icon('refresh', 14)} Atualizar Posições</button>
    `;
    toolbarEl.innerHTML = `
      <div class="kpi-group">
        <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todos (${s.total})</button>
        <button class="kpi-pill ${subpanelFilter === 'em_movimento' ? 'active' : ''}" onclick="setSubpanelFilter('em_movimento')"><span class="dot dot-purple"></span> Em Movimento (${s.emMovimento})</button>
        <button class="kpi-pill ${subpanelFilter === 'frigorifico' ? 'active' : ''}" onclick="setSubpanelFilter('frigorifico')">Frigoríficos (${s.frigorificos})</button>
        <button class="kpi-pill ${subpanelFilter === 'alerta_sinal' ? 'active' : ''}" onclick="setSubpanelFilter('alerta_sinal')"><span class="dot dot-red"></span> Sem Sinal (${s.semSinal})</button>
      </div>
      <div class="filter-group">
        <input class="search-input" type="search" placeholder="Buscar placa, coordenadas, cidade ou rastreador..."
               value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
      </div>
    `;
    return;
  }

  if (currentView === 'mapa_integracao') {
    titleEl.textContent = 'Conector de API de Rastreador & Simulador';
    subEl.textContent = 'Configure a conexão de testes liberada pelo gerente (com ou sem chave) ou simule o movimento em tempo real';
    actionsEl.innerHTML = `
      <button class="btn btn-outline" onclick="switchView('mapa_painel')">${icon('map', 14)} Voltar ao Mapa</button>
      <button class="btn btn-primary" onclick="testAndSyncTrackerApi()">${icon('plug', 14)} Testar Conexão Agora</button>
    `;
    toolbarEl.innerHTML = '';
    return;
  }

  // Carretas (Semirreboques)
  const carretas = state.veiculosCarga.filter(v => v.categoria === 'Carreta');
  const carretasVazias = carretas.filter(v => v.status === 'vazia' && !v.manutencao).length;
  const carretasManut = carretas.filter(v => v.status === 'vazia' && v.manutencao).length;
  const solCarretas = getFleetSolicitationCounts().carretas;
  titleEl.textContent = 'Sub-painel — Carretas';
  subEl.textContent = 'Visão individual das carretas (ativas no Painel Principal e em manutenção)';
  actionsEl.innerHTML = `
    <button class="btn btn-primary" onclick="openModal('novo_carreta')">+ Cadastrar Carreta</button>
  `;
  toolbarEl.innerHTML = `
    <div class="kpi-group">
      <button class="kpi-pill ${subpanelFilter === 'todos' ? 'active' : ''}" onclick="setSubpanelFilter('todos')">Todas (${carretas.length})</button>
      <button class="kpi-pill ${subpanelFilter === 'vazia' ? 'active' : ''}" onclick="setSubpanelFilter('vazia')"><span class="dot dot-green"></span> Vazias (${carretasVazias})</button>
      <button class="kpi-pill ${subpanelFilter === 'carregada' ? 'active' : ''}" onclick="setSubpanelFilter('carregada')"><span class="dot dot-blue"></span> Carregadas (${carretas.filter(v => v.status === 'carregada').length})</button>
      <button class="kpi-pill ${subpanelFilter === 'em_viagem' ? 'active' : ''}" onclick="setSubpanelFilter('em_viagem')"><span class="dot dot-purple"></span> Em Viagem (${carretas.filter(v => v.status === 'em_viagem').length})</button>
      <button class="kpi-pill ${subpanelFilter === 'manutencao' ? 'active' : ''}" onclick="setSubpanelFilter('manutencao')"><span class="dot dot-amber"></span> Manutenção (${carretasManut})</button>
      ${solCarretas > 0 ? `<button class="kpi-pill alert-red ${subpanelFilter === 'solicitada' ? 'active' : ''}" onclick="setSubpanelFilter('solicitada')"><span class="dot dot-red"></span> Solicit. Manut. (${solCarretas})</button>` : ''}
    </div>
    <div class="filter-group">
      <input class="search-input" type="search" placeholder="Buscar placa, carga ou local..."
             value="${escapeHtml(searchTerm)}" oninput="setSearchTerm(this.value)" />
    </div>
  `;
}

function setStatusFilter(val) {
  statusFilter = val;
  renderAll();
}

function setCategoryFilter(val) {
  categoryFilter = val;
  renderAll();
}

function setSubpanelFilter(val) {
  subpanelFilter = val;
  renderAll();
}

let __searchDebounceTimer = null;

function setSearchTerm(val) {
  searchTerm = String(val || '').trim().toLowerCase();
  clearTimeout(__searchDebounceTimer);
  if (!searchTerm) {
    renderContentArea();
    return;
  }
  __searchDebounceTimer = setTimeout(() => {
    renderContentArea();
  }, 45);
}

function renderHomeBarSegment(label, count, total, colorHex) {
  const pct = total ? Math.round((count / total) * 100) : 0;
  return `
    <div class="home-bar-row">
      <div class="home-bar-labels">
        <span>${escapeHtml(label)}</span>
        <strong>${count}${total ? ` (${pct}%)` : ''}</strong>
      </div>
      <div class="home-bar-track">
        <div class="home-bar-fill" style="width:${pct}%; background:${colorHex};"></div>
      </div>
    </div>
  `;
}

function renderHomeSemiGauge(pct, centerText, subLabel, color = '#34d399') {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const arcLen = 276.46;
  const dash = ((clamped / 100) * arcLen).toFixed(1);
  return `
    <svg width="214" height="114" viewBox="0 0 220 118" aria-hidden="true">
      <path d="M 22 104 A 88 88 0 0 1 198 104" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="16" stroke-linecap="round" />
      <path d="M 22 104 A 88 88 0 0 1 198 104" fill="none" stroke="${color}" stroke-width="16" stroke-linecap="round" stroke-dasharray="${dash} ${arcLen.toFixed(1)}" />
      <text x="110" y="82" text-anchor="middle" font-size="28" font-weight="850" fill="#ffffff">${escapeHtml(centerText)}</text>
      <text x="110" y="102" text-anchor="middle" font-size="11.5" font-weight="650" fill="#94a3b8">${escapeHtml(subLabel)}</text>
    </svg>
  `;
}

function renderHomeConcentricRings(rows, centerText) {
  const radii = [54, 42, 30, 18];
  const rings = rows.slice(0, 4).map((row, idx) => {
    const r = radii[idx];
    const circ = 2 * Math.PI * r;
    const pct = row.total > 0 ? Math.max(row.value > 0 ? 0.08 : 0, Math.min(1, row.value / row.total)) : 0;
    const len = (pct * circ).toFixed(1);
    return `
      <circle cx="62" cy="62" r="${r}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="7.5" />
      <circle cx="62" cy="62" r="${r}" fill="none" stroke="${row.color}" stroke-width="7.5" stroke-linecap="round" stroke-dasharray="${len} ${circ.toFixed(1)}" transform="rotate(-90 62 62)" />
    `;
  }).join('');
  return `
    <svg width="124" height="124" viewBox="0 0 124 124" style="flex-shrink:0;" aria-hidden="true">
      ${rings}
      <text x="62" y="67" text-anchor="middle" font-size="13.5" font-weight="850" fill="#ffffff">${escapeHtml(String(centerText))}</text>
    </svg>
  `;
}

// Render Página Principal Executiva (Executive Dark Telemetry — Tela Cheia)
function renderHomeHub() {
  const emp = getCurrentEmpresa();
  const veiculos = state.veiculosCarga || [];
  const cavalos = state.cavalos || [];
  const motoristas = state.motoristas || [];

  const painelVeiculos = veiculos.filter(isVisibleInPainelPrincipal);
  const emOperacao = painelVeiculos.length;
  const vaziasOp = painelVeiculos.filter(v => v.status === 'vazia').length;
  const carregadasOp = painelVeiculos.filter(v => v.status === 'carregada').length;
  const emViagemOp = painelVeiculos.filter(v => v.status === 'em_viagem').length;
  const oficinaOp = Math.max(0, veiculos.length - emOperacao);
  const opActivePct = veiculos.length ? Math.round((emOperacao / veiculos.length) * 100) : 100;

  const dispSnap = getDisponiveisSnapshot();
  const totalDispRecursos = dispSnap.motoristas.length + dispSnap.carretas.length + dispSnap.cavalos.length + dispSnap.trucks.length;
  const totalDispPool = motoristas.length
    + veiculos.filter(v => v.categoria === 'Carreta').length
    + cavalos.length
    + veiculos.filter(v => ['Truck', '3/4', 'Fiorino'].includes(v.categoria)).length;
  const motDispPct = motoristas.length ? Math.round((dispSnap.motoristas.length / motoristas.length) * 100) : 0;
  const folgaMotsCount = motoristas.filter(m => getEffectiveMotoristaStatus(m) === 'folga').length;
  const feriasMotsCount = motoristas.filter(m => getEffectiveMotoristaStatus(m) === 'ferias').length;
  const sePendentesCount = (state.solicitacoesEspeciais || []).filter(se => se.status === 'pendente').length;
  const cnhBuckets = ['EE', 'E', 'D', 'C', 'B'].map(cnh => ({
    cnh,
    count: dispSnap.motoristas.filter(m => m.cnh === cnh).length
  })).filter(b => b.count > 0);

  const carretasAll = veiculos.filter(v => v.categoria === 'Carreta').length;
  const motAll = veiculos.filter(v => ['Truck', '3/4', 'Fiorino'].includes(v.categoria)).length;
  const availRows = [
    { label: 'Motoristas Disp.', value: dispSnap.motoristas.length, total: motoristas.length, color: '#34d399' },
    { label: 'Carretas Livres', value: dispSnap.carretas.length, total: carretasAll, color: '#38bdf8' },
    { label: 'Cavalos Livres', value: dispSnap.cavalos.length, total: cavalos.length, color: '#818cf8' },
    { label: 'Truck/3-4/Fiorino', value: dispSnap.trucks.length, total: motAll, color: '#fbbf24' }
  ];

  const maint = getMaintenanceDashboardCounts();
  const maintAll = getAllMaintenanceEntries();
  const maintFree = Math.max(0, maintAll.length - maint.naOficina - maint.solicitadas);
  const maintAvailPct = maintAll.length ? Math.round(((maintAll.length - maint.naOficina) / maintAll.length) * 100) : 100;
  const maintOver30 = maintAll.filter(e => {
    const info = getDaysWithoutMaintenanceInfo(e.unit);
    return info.days !== null && info.days >= 30;
  }).length;

  const grStats = getGrDashboardStats();
  const grAlertCount = grStats.totalPend + grStats.totalBloq;
  const grTotalAll = grStats.totalAptos + grStats.totalPend + grStats.totalBloq;
  const grAptoPct = grTotalAll ? Math.round((grStats.totalAptos / grTotalAll) * 100) : 100;
  const grPendPct = grTotalAll ? Math.round((grStats.totalPend / grTotalAll) * 100) : 0;
  const grBloqPct = grTotalAll ? Math.max(0, 100 - grAptoPct - grPendPct) : 0;

  const cmpStats = getComprasDashboardStats();
  const mapaStats = getMapaTelemetryStats();
  const cfg = getRastreamentoConfig();
  const trackedUnits = getTrackedFleetUnits();
  const movingPct = mapaStats.total ? Math.round((mapaStats.emMovimento / mapaStats.total) * 100) : 0;

  const catCols = [
    { cat: 'Carreta', total: carretasAll, color: '#38bdf8' },
    { cat: 'Truck', total: veiculos.filter(v => v.categoria === 'Truck').length, color: '#fbbf24' },
    { cat: '3/4', total: veiculos.filter(v => v.categoria === '3/4').length, color: '#a78bfa' },
    { cat: 'Fiorino', total: veiculos.filter(v => v.categoria === 'Fiorino').length, color: '#22d3ee' },
    { cat: 'Cavalo', total: cavalos.length, color: '#64748b' }
  ];
  const maxCatTotal = Math.max(1, ...catCols.map(c => c.total));
  const ribTotal = Math.max(1, emViagemOp + carregadasOp + vaziasOp + oficinaOp);

  const cmpTotalSteps = Math.max(1, cmpStats.solicitadas, cmpStats.cotacoes, cmpStats.aprovadas, cmpStats.transito);
  const cmpFunnelSteps = [
    { step: '1. Solicitadas', count: cmpStats.solicitadas, tag: 'Fila inicial', color: '#d97706' },
    { step: '2. Em Cotação', count: cmpStats.cotacoes, tag: 'Fornecedores', color: '#0284c7' },
    { step: '3. OC Aprovada', count: cmpStats.aprovadas, tag: 'Emitida', color: '#7c3aed' },
    { step: '4. Em Trânsito', count: cmpStats.transito, tag: 'Entrega', color: '#0d9488' }
  ];

  const scenarioSwitcherHtml = (isMaster() && platformState.empresas.length > 1) ? `
    <div class="scenario-switcher-bar" style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
      ${platformState.empresas.map(e => {
        const isCurr = emp && emp.id === e.id;
        return `<button type="button" class="kpi-pill ${isCurr ? 'active' : ''}" onclick="enterCompanyAsMaster('${e.id}')">${escapeHtml(e.nome)}</button>`;
      }).join('')}
    </div>
  ` : '';

  return `
    <div class="home-hub home-exec">
      <section class="home-top-strip">
        <div class="home-top-header">
          <div class="home-top-title">
            <h2>Painel Executivo — ${escapeHtml(emp?.nome || 'FrotaControl')}</h2>
            <p>Acesse os módulos acima ou acompanhe os indicadores operacionais em tempo real</p>
          </div>
          ${scenarioSwitcherHtml}
        </div>

        <nav class="home-modules-bar" aria-label="Módulos do sistema">
          <button type="button" class="home-mod-pill c-azul" onclick="enterModule('frota')">
            <span class="home-mod-icon">${icon('truck', 15)}</span>
            <span>Controle de Frota</span>
          </button>
          <button type="button" class="home-mod-pill c-laranja" onclick="enterModule('manutencao')">
            <span class="home-mod-icon">${icon('wrench', 15)}</span>
            <span>Manutenção</span>
          </button>
          <button type="button" class="home-mod-pill c-roxo" onclick="enterModule('gr')">
            <span class="home-mod-icon">${icon('shield', 15)}</span>
            <span>Gerenciamento de Risco</span>
          </button>
          <button type="button" class="home-mod-pill c-verde" onclick="enterModule('compras')">
            <span class="home-mod-icon">${icon('bag', 15)}</span>
            <span>Compras</span>
          </button>
          <button type="button" class="home-mod-pill c-ciano" onclick="enterModule('mapa')">
            <span class="home-mod-icon">${icon('map', 15)}</span>
            <span>Mapa Ao Vivo</span>
          </button>
        </nav>
      </section>

      <section class="home-exec-kpis">
        <button type="button" class="home-exec-kpi" onclick="enterModule('frota')">
          <div class="home-exec-kpi-top"><span class="home-exec-kpi-lbl">Em Operação</span><span class="home-exec-kpi-delta">${opActivePct}% ativos</span></div>
          <div class="home-exec-kpi-main">
            <div><div class="home-exec-kpi-val">${emOperacao}</div><div class="home-exec-kpi-sub">${emViagemOp} viagem • ${carregadasOp} carreg.</div></div>
            <svg width="56" height="22" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 20 L16 15 L30 17 L44 9 L62 4" fill="none" stroke="#3b82f6" stroke-width="2.2" stroke-linecap="round"/></svg>
          </div>
        </button>

        <button type="button" class="home-exec-kpi" onclick="switchView('disponibilidade')">
          <div class="home-exec-kpi-top"><span class="home-exec-kpi-lbl">Motoristas Livres</span><span class="home-exec-kpi-delta">${motDispPct}% eq.</span></div>
          <div class="home-exec-kpi-main">
            <div><div class="home-exec-kpi-val">${dispSnap.motoristas.length}<small>/${motoristas.length}</small></div><div class="home-exec-kpi-sub">${folgaMotsCount} folga • ${feriasMotsCount} férias</div></div>
            <svg width="56" height="22" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 16 L18 12 L34 14 L50 8 L62 7" fill="none" stroke="#34d399" stroke-width="2.2" stroke-linecap="round"/></svg>
          </div>
        </button>

        <button type="button" class="home-exec-kpi" onclick="switchView('disponibilidade')">
          <div class="home-exec-kpi-top"><span class="home-exec-kpi-lbl">Veículos Livres</span><span class="home-exec-kpi-delta b">Prontos</span></div>
          <div class="home-exec-kpi-main">
            <div><div class="home-exec-kpi-val">${dispSnap.carretas.length + dispSnap.cavalos.length + dispSnap.trucks.length}</div><div class="home-exec-kpi-sub">${dispSnap.carretas.length} car. • ${dispSnap.trucks.length} mot.</div></div>
            <svg width="56" height="22" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 19 L20 13 L38 15 L52 7 L62 5" fill="none" stroke="#22d3ee" stroke-width="2.2" stroke-linecap="round"/></svg>
          </div>
        </button>

        <button type="button" class="home-exec-kpi" onclick="enterModule('manutencao')">
          <div class="home-exec-kpi-top"><span class="home-exec-kpi-lbl">Manutenção</span><span class="home-exec-kpi-delta w">${maint.solicitadas} aguard.</span></div>
          <div class="home-exec-kpi-main">
            <div><div class="home-exec-kpi-val">${maint.naOficina}</div><div class="home-exec-kpi-sub">${maint.naOficina} em oficina • ${maintAll.length} un.</div></div>
            <svg width="56" height="22" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 8 L20 12 L38 10 L52 17 L62 15" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round"/></svg>
          </div>
        </button>

        <button type="button" class="home-exec-kpi" onclick="enterModule('gr')">
          <div class="home-exec-kpi-top"><span class="home-exec-kpi-lbl">Prontidão GR</span><span class="home-exec-kpi-delta ${grAlertCount > 0 ? 'r' : ''}">${grAlertCount ? `${grAlertCount} alertas` : 'OK'}</span></div>
          <div class="home-exec-kpi-main">
            <div><div class="home-exec-kpi-val">${grAptoPct}%</div><div class="home-exec-kpi-sub">${grStats.totalAptos} aptos de ${grTotalAll}</div></div>
            <svg width="56" height="22" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 17 L18 14 L36 10 L52 12 L62 6" fill="none" stroke="#a78bfa" stroke-width="2.2" stroke-linecap="round"/></svg>
          </div>
        </button>

        <button type="button" class="home-exec-kpi" onclick="enterModule('compras')">
          <div class="home-exec-kpi-top"><span class="home-exec-kpi-lbl">Compras Ativas</span><span class="home-exec-kpi-delta">${cmpStats.ativas} OCs</span></div>
          <div class="home-exec-kpi-main">
            <div><div class="home-exec-kpi-val" style="font-size:${cmpStats.valorAberto ? '19px' : '24px'};">${cmpStats.valorAberto ? formatCurrencyBRL(cmpStats.valorAberto) : '0'}</div><div class="home-exec-kpi-sub">${cmpStats.ativas ? `${cmpStats.veiculosParados} veíc. aguard. peça` : 'Sem OC pendente'}</div></div>
            <svg width="52" height="22" viewBox="0 0 64 24" aria-hidden="true"><path d="M2 19 L18 15 L34 16 L50 9 L62 4" fill="none" stroke="#2dd4bf" stroke-width="2.2" stroke-linecap="round"/></svg>
          </div>
        </button>
      </section>

      <section class="home-presentation-grid">
        <!-- Card 1: Veículos em Operação (Ribbon + Barras Verticais por Categoria) -->
        <article class="home-chart-card">
          <div class="home-chart-head">
            <div>
              <div class="home-chart-title">Veículos em Operação</div>
              <div class="home-chart-sub">${veiculos.length} equip. de carga + ${cavalos.length} cavalos</div>
            </div>
            <button type="button" class="btn-exec-open" onclick="enterModule('frota')">Frota <span class="ic-box">↗</span></button>
          </div>
          <div>
            <div class="exec-rib-bar">
              ${emViagemOp > 0 ? `<div style="width:${(emViagemOp / ribTotal * 100).toFixed(1)}%;background:#a78bfa;"></div>` : ''}
              ${carregadasOp > 0 ? `<div style="width:${(carregadasOp / ribTotal * 100).toFixed(1)}%;background:#38bdf8;"></div>` : ''}
              ${vaziasOp > 0 ? `<div style="width:${(vaziasOp / ribTotal * 100).toFixed(1)}%;background:#34d399;"></div>` : ''}
              ${oficinaOp > 0 ? `<div style="width:${(oficinaOp / ribTotal * 100).toFixed(1)}%;background:#fbbf24;"></div>` : ''}
            </div>
            <div class="exec-rib-legend">
              <span>Viagem <strong>${emViagemOp}</strong></span>
              <span>Carreg. <strong>${carregadasOp}</strong></span>
              <span>Vazios <strong>${vaziasOp}</strong></span>
              <span>Oficina <strong>${oficinaOp}</strong></span>
            </div>
          </div>
          <div class="exec-col-chart">
            ${catCols.map(c => {
              const hPct = c.total > 0 ? Math.max(16, Math.round((c.total / maxCatTotal) * 86)) : 4;
              return `
                <div class="exec-col-item">
                  <span class="exec-col-num">${c.total}</span>
                  <div class="exec-col-bar" style="height:${hPct}%;background:${c.total > 0 ? c.color : 'rgba(148,163,184,0.18)'};"></div>
                  <span class="exec-col-lbl">${escapeHtml(c.cat)}</span>
                </div>
              `;
            }).join('')}
          </div>
          <div class="home-card-foot">
            <span>Taxa ativa: <strong>${opActivePct}%</strong></span>
            <span><strong>${emOperacao}</strong> em operação</span>
          </div>
        </article>

        <!-- Card 2: Tipo de Disponibilidade (Anel Concêntrico + Barras de Recursos) -->
        <article class="home-chart-card">
          <div class="home-chart-head">
            <div>
              <div class="home-chart-title">Tipo de Disponibilidade</div>
              <div class="home-chart-sub">${totalDispRecursos} recurso(s) prontos de ${totalDispPool}</div>
            </div>
            <button type="button" class="btn-exec-open" onclick="switchView('disponibilidade')">4 Colunas <span class="ic-box">↗</span></button>
          </div>
          <div class="exec-radial-mid">
            ${renderHomeConcentricRings(availRows, totalDispRecursos)}
            <div class="exec-alloc-list">
              ${availRows.map(row => {
                const w = row.total > 0 ? Math.round((row.value / row.total) * 100) : 0;
                return `
                  <div class="exec-alloc-item">
                    <div class="exec-alloc-head"><span>${escapeHtml(row.label)}</span><span>${row.value}/${row.total}</span></div>
                    <div class="exec-alloc-track"><div class="exec-alloc-fill" style="width:${w}%;background:${row.color};"></div></div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
          <div class="home-card-foot">
            <span>${cnhBuckets.length ? `CNH <strong>${cnhBuckets.map(b => `${escapeHtml(b.cnh)}:${b.count}`).join(' ')}</strong> • ` : ''}Folga <strong>${folgaMotsCount}</strong> • Férias <strong>${feriasMotsCount}</strong></span>
            ${sePendentesCount ? `<button type="button" class="home-foot-alert-btn" onclick="switchView('solicitacoes_especiais')">Solic. Especial: ${sePendentesCount} ↗</button>` : ''}
          </div>
        </article>

        <!-- Card 3: Manutenção & Oficina (Gauge 180° + Placar 3 Blocos) -->
        <article class="home-chart-card">
          <div class="home-chart-head">
            <div>
              <div class="home-chart-title">Manutenção &amp; Oficina</div>
              <div class="home-chart-sub">Saúde mecânica e OS (${maintAll.length} un.)</div>
            </div>
            <button type="button" class="btn-exec-open" onclick="enterModule('manutencao')">Oficina <span class="ic-box">↗</span></button>
          </div>
          <div class="exec-gauge-box">
            ${renderHomeSemiGauge(maintAvailPct, `${maintAvailPct}%`, 'Disponibilidade Mecânica', '#34d399')}
            <div class="exec-s3-grid">
              <div class="exec-s3-tile"><div class="exec-s3-lbl">Op. Livre</div><div class="exec-s3-val" style="color:#34d399;">${maintFree}</div></div>
              <div class="exec-s3-tile"><div class="exec-s3-lbl">Aguard. Prog.</div><div class="exec-s3-val" style="color:#818cf8;">${maint.solicitadas}</div></div>
              <div class="exec-s3-tile"><div class="exec-s3-lbl">Na Oficina</div><div class="exec-s3-val" style="color:#fbbf24;">${maint.naOficina}</div></div>
            </div>
          </div>
          <div class="home-card-foot">
            <span style="color:${maintOver30 > 0 ? '#f87171' : '#34d399'};font-weight:700;">+30d sem manut.: ${maintOver30}</span>
            <span><strong>${maint.historicoTotal}</strong> OS no histórico</span>
          </div>
        </article>

        <!-- Card 4: Gerenciamento de Risco (GR) (Barra de Conformidade + Blocos) -->
        <article class="home-chart-card">
          <div class="home-chart-head">
            <div>
              <div class="home-chart-title">Gerenciamento de Risco (GR)</div>
              <div class="home-chart-sub">Aptidão cadastral, checklists e rastreamento</div>
            </div>
            <button type="button" class="btn-exec-open" onclick="enterModule('gr')">Painel GR <span class="ic-box">↗</span></button>
          </div>
          <div class="exec-gr-stack">
            <div>
              <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;margin-bottom:5px;">
                <span>Conformidade GR</span>
                <span style="color:#34d399;">${grAptoPct}% Aptos (${grStats.totalAptos}/${grTotalAll})</span>
              </div>
              <div class="exec-gr-bar">
                ${grAptoPct > 0 ? `<div style="width:${grAptoPct}%;background:#34d399;"></div>` : ''}
                ${grPendPct > 0 ? `<div style="width:${grPendPct}%;background:#fbbf24;"></div>` : ''}
                ${grBloqPct > 0 ? `<div style="width:${grBloqPct}%;background:#f87171;"></div>` : ''}
              </div>
            </div>
            <div class="exec-gr-cards">
              <div class="exec-gr-card ok"><div style="font-size:20px;font-weight:850;color:#fff;">${grStats.totalAptos}</div><div style="font-size:11px;color:#94a3b8;">Aptos GR</div></div>
              <div class="exec-gr-card w"><div style="font-size:20px;font-weight:850;color:#fff;">${grStats.totalPend}</div><div style="font-size:11px;color:#94a3b8;">Pendentes</div></div>
              <div class="exec-gr-card r"><div style="font-size:20px;font-weight:850;color:#fff;">${grStats.totalBloq}</div><div style="font-size:11px;color:#94a3b8;">Bloqueados</div></div>
            </div>
          </div>
          <div class="home-card-foot">
            <span>Checklists em dia: <strong>${grStats.chkEmDia}/${grStats.totalUnits}</strong></span>
            <span style="color:${grStats.sinalAlerta > 0 ? '#fbbf24' : '#34d399'};font-weight:700;">Sinal GPS alerta: ${grStats.sinalAlerta}</span>
          </div>
        </article>

        <!-- Card 5: Compras & Suprimentos (Pipeline Funnel) -->
        <article class="home-chart-card">
          <div class="home-chart-head">
            <div>
              <div class="home-chart-title">Compras &amp; Suprimentos</div>
              <div class="home-chart-sub">Pipeline de ${cmpStats.ativas} OC(s) ativas${cmpStats.valorAberto ? ` (${formatCurrencyBRL(cmpStats.valorAberto)})` : ''}</div>
            </div>
            <button type="button" class="btn-exec-open" onclick="enterModule('compras')">Compras <span class="ic-box">↗</span></button>
          </div>
          <div class="exec-funnel">
            ${cmpFunnelSteps.map((s, idx) => {
              const baseRatio = cmpStats.ativas > 0 ? Math.max(s.count > 0 ? 28 : 8, Math.round((s.count / cmpTotalSteps) * 100)) : Math.max(12, 92 - idx * 18);
              const widthPct = s.count > 0 ? baseRatio : 0;
              return `
                <div class="exec-f-step">
                  <span>${escapeHtml(s.step)}</span>
                  <div class="exec-f-track">
                    ${widthPct > 0 ? `<div class="exec-f-bar" style="width:${widthPct}%;background:${s.color};">${escapeHtml(s.tag)}</div>` : ''}
                  </div>
                  <span class="exec-f-amt">${s.count} OC</span>
                </div>
              `;
            }).join('')}
          </div>
          <div class="home-card-foot">
            <span style="color:${cmpStats.veiculosParados > 0 ? '#f87171' : '#94a3b8'};font-weight:700;">Veíc. parados: ${cmpStats.veiculosParados}</span>
            <span><strong>${(state.fornecedores || []).length}</strong> fornecedores ativos</span>
          </div>
        </article>

        <!-- Card 6: Mapa & Rastreamento GPS (Gráfico Original em Rosca Preservar) -->
        <article class="home-chart-card">
          <div class="home-chart-head">
            <div>
              <div class="home-chart-title">Mapa &amp; Rastreamento GPS</div>
              <div class="home-chart-sub">Posição atual via ${cfg.modo === 'simulador' ? 'Simulador GPS' : escapeHtml(cfg.provedor)}</div>
            </div>
            <button type="button" class="btn-exec-open" onclick="enterModule('mapa')">Abrir Mapa <span class="ic-box">↗</span></button>
          </div>
          <div class="maint-donut-row">
            ${renderSvgDonut([
              { value: mapaStats.emMovimento, color: '#a78bfa' },
              { value: mapaStats.carregadas + mapaStats.vazias, color: '#38bdf8' },
              { value: mapaStats.manutencao, color: '#fbbf24' },
              { value: mapaStats.semSinal, color: '#f87171' }
            ], `${movingPct}%`, 'Em Rota')}
            <div class="maint-chart-legend">
              <div class="maint-legend-item"><span class="maint-legend-left"><span class="maint-legend-dot" style="background:#a78bfa;"></span>Em Movimento</span><strong>${mapaStats.emMovimento}</strong></div>
              <div class="maint-legend-item"><span class="maint-legend-left"><span class="maint-legend-dot" style="background:#38bdf8;"></span>No Pátio</span><strong>${mapaStats.carregadas + mapaStats.vazias}</strong></div>
              <div class="maint-legend-item"><span class="maint-legend-left"><span class="maint-legend-dot" style="background:#fbbf24;"></span>Oficina</span><strong>${mapaStats.manutencao}</strong></div>
              <div class="maint-legend-item"><span class="maint-legend-left"><span class="maint-legend-dot" style="background:#f87171;"></span>Alerta Sinal</span><strong>${mapaStats.semSinal}</strong></div>
            </div>
          </div>
          <div class="home-card-foot">
            <div class="home-chip-stats">
              ${trackedUnits.filter(u => u.emMovimento).slice(0, 2).map(u => `<span class="meta-pill ok">${escapeHtml(u.placa)} • ${Math.round(u.telemetria.velocidadeKmh || 0)} km/h</span>`).join('') || '<span class="meta-pill">Monitorando pátio e garagem</span>'}
            </div>
          </div>
        </article>
      </section>
    </div>
  `;
}

// Render Painel Principal (Kanban)
function filterVehicles(list) {
  return list.filter(v => {
    if (statusFilter === 'solicitada_manut' && !getCardPendingSolicitations(v).length) return false;
    if (categoryFilter !== 'todos' && v.categoria !== categoryFilter) return false;
    if (!searchTerm) return true;
    const cavalo = v.cavaloId ? getCavaloById(v.cavaloId) : null;
    const mot = v.motoristaId ? getMotoristaById(v.motoristaId) : null;
    const haystack = [
      v.placa,
      v.categoria,
      v.tipoBau,
      v.subtipo,
      v.localAtual,
      v.carga?.identificacao,
      v.carga?.volume,
      v.carga?.destino,
      v.solicitacaoManutencao?.motivo,
      cavalo?.placa,
      cavalo?.modelo,
      cavalo?.solicitacaoManutencao?.motivo,
      mot?.nome
    ].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(searchTerm);
  });
}

function renderDisponibilidadeSection() {
  const match = text => !searchTerm || String(text || '').toLowerCase().includes(searchTerm);
  const snap = getDisponiveisSnapshot();

  const motDisp = snap.motoristas.filter(m => match(`${m.nome} cnh ${m.cnh} ${m.obs}`));
  const carretasDisp = snap.carretas.filter(v => match(`${v.placa} ${v.subtipo} ${v.tipoBau} ${v.bitremPosicao} ${v.localAtual}`));
  const cavalosDisp = snap.cavalos.filter(c => match(`${c.placa} ${c.modelo} ${c.especificacao}`));
  const trucksDisp = snap.trucks.filter(v => match(`${v.placa} ${v.categoria} ${v.tipoBau} ${v.subtipo} ${v.localAtual}`));

  return `
    <div class="availability-grid">
      <!-- Coluna 1: Motoristas -->
      <div class="avail-col col-mot">
        <div class="avail-col-header">
          <span class="info-line">${icon('user', 13)} Motoristas</span>
          <span class="col-count">${motDisp.length}</span>
        </div>
        ${motDisp.length ? motDisp.map(m => {
          const dias = getDaysSince(m.ultimaFolgaEm);
          const isEE = m.cnh === 'EE';
          const isE = m.cnh === 'E';
          const isD = m.cnh === 'D';
          const isC = m.cnh === 'C';
          const badgeCls = isEE ? 'badge-purple' : (isE ? 'badge-green' : (isD ? 'badge-amber' : (isC ? 'badge-blue' : 'badge-cyan')));
          const desc = isEE ? 'Bitrem, Carreta e todos' : (isE ? 'Carreta simples, Truck, 3/4, Fiorino' : (isD ? 'Truck, 3/4, Fiorino e Cavalo solo' : (isC ? 'Truck, 3/4 e Fiorino' : 'Somente Fiorino')));
          const solo = getSoloCavaloForMotorista(m.id);
          const canAttachCavalo = canDriverOperateVehicle(m, 'Cavalo') && state.cavalos.length > 0;
          return `
            <div class="avail-card">
              <div class="avail-card-top">
                <span class="avail-card-title">${escapeHtml(m.nome)}</span>
                <span class="badge ${badgeCls}">CNH ${escapeHtml(m.cnh)}</span>
              </div>
              <div class="avail-card-meta">${desc}</div>
              ${solo ? `<div class="avail-card-meta info-line">${icon('truck', 12)} Cavalo: ${escapeHtml(solo.placa)}</div>` : ''}
              <div class="avail-card-top" style="margin-top:2px;">
                <span class="avail-card-meta">${dias === 0 ? 'Folga hoje' : `${dias}d sem folga`}</span>
                ${solo
                  ? `<button class="linked-link-btn" onclick="desatrelarCavaloMotorista('${solo.id}')">Desatrelar</button>`
                  : (canAttachCavalo ? `<button class="linked-link-btn" onclick="openModal('atrelar_cavalo', '${m.id}')">Atrelar Cavalo</button>` : '')}
              </div>
            </div>
          `;
        }).join('') : '<div class="empty-state">Nenhum disponível</div>'}
      </div>

      <!-- Coluna 2: Carretas -->
      <div class="avail-col col-car">
        <div class="avail-col-header">
          <span class="info-line">${icon('box', 13)} Carretas</span>
          <span class="col-count">${carretasDisp.length}</span>
        </div>
        ${carretasDisp.length ? carretasDisp.map(v => `
          <div class="avail-card">
            <div class="avail-card-top">
              <span class="avail-card-title">${escapeHtml(v.placa)}${v.bitremPosicao ? ` <span class="badge badge-purple">${escapeHtml(v.bitremPosicao)}</span>` : ''}</span>
              <button class="linked-link-btn" onclick="openModal('carregar', '${v.id}')">+ Carregar</button>
            </div>
            <div class="avail-card-meta">${escapeHtml(formatCarretaMeta(v))}</div>
            <div class="avail-card-meta info-line">${icon('pin', 12)} ${escapeHtml(v.localAtual)}</div>
          </div>
        `).join('') : '<div class="empty-state">Nenhuma disponível</div>'}
      </div>

      <!-- Coluna 3: Cavalos -->
      <div class="avail-col col-cav">
        <div class="avail-col-header">
          <span class="info-line">${icon('truck', 13)} Cavalos</span>
          <span class="col-count">${cavalosDisp.length}</span>
        </div>
        ${cavalosDisp.length ? cavalosDisp.map(c => {
          const motSolo = c.motoristaId ? getMotoristaById(c.motoristaId) : null;
          return `
            <div class="avail-card">
              <div class="avail-card-top">
                <span class="avail-card-title">${escapeHtml(c.placa)}</span>
                <span class="badge ${c.especificacao === 'Blindado' ? 'badge-purple' : (c.especificacao === 'Preparado' ? 'badge-blue' : 'badge-green')}">${escapeHtml(c.especificacao || 'Convencional')}</span>
              </div>
              <div class="avail-card-meta">${escapeHtml(c.modelo)}</div>
              ${motSolo ? `<div class="avail-card-meta info-line">${icon('user', 12)} ${escapeHtml(motSolo.nome)}</div>` : ''}
            </div>
          `;
        }).join('') : '<div class="empty-state">Nenhum disponível</div>'}
      </div>

      <!-- Coluna 4: Truck / 3/4 / Fiorino -->
      <div class="avail-col col-trk">
        <div class="avail-col-header">
          <span class="info-line">${icon('truck', 13)} Truck / 3/4 / Fiorino</span>
          <span class="col-count">${trucksDisp.length}</span>
        </div>
        ${trucksDisp.length ? trucksDisp.map(v => `
          <div class="avail-card">
            <div class="avail-card-top">
              <span class="avail-card-title">${escapeHtml(v.placa)} <span class="badge ${getCategoryBadgeClass(v.categoria)}">${escapeHtml(v.categoria)}</span></span>
              <button class="linked-link-btn" onclick="openModal('carregar', '${v.id}')">+ Carregar</button>
            </div>
            ${formatCarretaMeta(v) ? `<div class="avail-card-meta">${escapeHtml(formatCarretaMeta(v))}</div>` : ''}
            <div class="avail-card-meta info-line">${icon('pin', 12)} ${escapeHtml(v.localAtual)}</div>
          </div>
        `).join('') : '<div class="empty-state">Nenhum disponível</div>'}
      </div>
    </div>
  `;
}

function renderPainelPrincipal() {
  const filtered = filterVehicles(state.veiculosCarga.filter(isVisibleInPainelPrincipal));
  const cols = [
    { key: 'vazia', title: 'Vazias', dot: 'dot-green', hint: 'Com local informado' },
    { key: 'carregada', title: 'Carregadas', dot: 'dot-blue', hint: 'Carga + Volume' },
    { key: 'em_viagem', title: 'Em Viagem', dot: 'dot-purple', hint: 'Em rota / trânsito' }
  ];

  const activeCols = (statusFilter === 'todos' || statusFilter === 'solicitada_manut')
    ? cols
    : cols.filter(c => c.key === statusFilter);
  const gridStyle = activeCols.length === 1 ? 'style="grid-template-columns: minmax(0, 400px);"' : '';

  return `
    <div class="kanban-grid" ${gridStyle}>
      ${activeCols.map(col => {
        const items = filtered.filter(v => v.status === col.key);
        return `
          <section class="kanban-col col-${col.key}">
            <div class="col-header">
              <div class="col-title-wrap">
                <span class="dot ${col.dot}"></span>
                <h2 class="col-title">${col.title}</h2>
                <span class="col-count">${items.length}</span>
              </div>
              <span class="col-hint">${col.hint}</span>
            </div>
            <div class="cards-stack">
              ${items.length ? items.map(renderVehicleCard).join('') : '<div class="empty-state">Nenhum veículo nesta coluna.</div>'}
            </div>
          </section>
        `;
      }).join('')}
    </div>
  `;
}

function renderVehicleCard(v) {
  const cavalo = v.cavaloId ? getCavaloById(v.cavaloId) : null;
  const motorista = v.motoristaId ? getMotoristaById(v.motoristaId) : null;
  const bitremB2 = getBitremB2(v);
  const parentB1 = v.bitremPosicao === 'B2' ? getParentB1ForB2(v.id) : null;
  const highlightClass = highlightedVehicleId === v.id ? 'highlight' : '';

  const bitremLine = bitremB2
    ? `<div class="info-line info-row-muted">${icon('link', 12)} <span><strong>Bitrem B1+B2:</strong> acoplada com ${escapeHtml(bitremB2.placa)}</span></div>`
    : (parentB1 ? `<div class="info-line info-row-muted">${icon('link', 12)} <span>Acoplada ao B1 ${escapeHtml(parentB1.placa)}</span></div>` : '');

  const cavaloSpecLabel = cavalo ? `${escapeHtml(cavalo.placa)}${cavalo.especificacao && cavalo.especificacao !== 'Convencional' ? ' • ' + escapeHtml(cavalo.especificacao) : ''}` : '';
  const pendingSolicitations = getCardPendingSolicitations(v);
  const notifIconHtml = renderMaintNotifTrigger(pendingSolicitations);
  const grAlerts = getCardGrAlerts(v);
  const grAlertHtml = renderGrAlertTrigger(grAlerts);
  const comprasAlertHtml = renderUnitComprasAlertTrigger('veiculo', v.id, true);

  let bodyHtml = '';
  let actionsHtml = '';

  if (v.status === 'vazia') {
    bodyHtml = `
      <div class="info-line">${icon('pin')} <span>${escapeHtml(v.localAtual || 'Local não informado')}</span></div>
      ${bitremLine}
      ${v.manutencao ? `<div class="badge badge-amber" style="width:fit-content;">${icon('wrench', 12)} Manutenção há ${formatElapsed(v.manutencaoDesde)}</div>` : ''}
      ${v.categoria === 'Carreta' && cavalo ? `<div class="info-line info-row-muted">${icon('truck')} ${cavaloSpecLabel} (${escapeHtml(cavalo.modelo)})${motorista ? ' • ' + escapeHtml(motorista.nome) : ''}</div>` : (motorista ? `<div class="info-line info-row-muted">${icon('user')} ${escapeHtml(motorista.nome)}</div>` : '')}
    `;
    if (parentB1) {
      actionsHtml = `<button class="btn btn-sm btn-outline btn-flex" onclick="jumpToPanelCard('${parentB1.id}')">Ver Bitrem B1 (${escapeHtml(parentB1.placa)})</button>`;
    } else {
      const soltarBtn = (v.cavaloId || v.motoristaId)
        ? `<button class="btn btn-sm btn-outline" onclick="soltarVinculoVazio('${v.id}')" title="Desvincular cavalo/motorista">Soltar</button>`
        : '';
      const enviarOficinaBtn = (!v.manutencao && v.solicitacaoManutencao)
        ? `<button class="btn btn-sm btn-amber" onclick="toggleVeiculoManutencao('${v.id}')" title="Enviar para a oficina agora">Manutenção</button>`
        : '';
      actionsHtml = v.manutencao
        ? `<button class="btn btn-sm btn-outline btn-flex" onclick="toggleVeiculoManutencao('${v.id}')">Liberar da Manutenção</button>`
        : `
          <button class="btn btn-sm btn-green btn-flex" onclick="openModal('carregar', '${v.id}')">+ Carregar</button>
          <button class="btn btn-sm btn-outline" onclick="openModal('mudar_local', '${v.id}')">Local</button>
          ${soltarBtn}
          ${enviarOficinaBtn}
        `;
    }
  } else if (v.status === 'carregada') {
    bodyHtml = `
      <div class="info-line">${icon('box')} <span><strong>${escapeHtml(v.carga?.identificacao)}</strong>${v.carga?.volume ? ` • ${escapeHtml(v.carga.volume)}` : ''}${v.carga?.peso ? ' (' + escapeHtml(v.carga.peso) + ')' : ''}</span></div>
      ${bitremLine}
      <div class="info-line info-row-muted">
        ${icon('clock')} <span>${v.carga?.destino ? `${escapeHtml(v.carga.destino)} • ` : ''}${formatElapsed(v.carga?.carregadoTimestamp)}</span>
      </div>
      ${v.localAtual && v.localAtual !== 'Em trânsito' ? `<div class="info-line info-row-muted">${icon('pin')} <span>${escapeHtml(v.localAtual)}${v.carga?.retornoObs ? ' • ' + escapeHtml(v.carga.retornoObs) : ''}</span></div>` : ''}
      <div class="info-line info-row-muted">
        ${icon('truck')} <span>${v.categoria === 'Carreta'
          ? (cavalo ? cavaloSpecLabel : 'Sem cavalo (no pátio)')
          : escapeHtml(v.categoria)
        }${motorista ? ` • ${escapeHtml(motorista.nome)}` : ''}</span>
      </div>
    `;
    if (parentB1) {
      actionsHtml = `<button class="btn btn-sm btn-outline btn-flex" onclick="jumpToPanelCard('${parentB1.id}')">Ver Bitrem B1 (${escapeHtml(parentB1.placa)})</button>`;
    } else {
      const bitremBtn = v.bitremPosicao === 'B1'
        ? (v.bitremParId
          ? `<button class="btn btn-sm btn-outline" onclick="desacoplarB2('${v.id}')">Soltar B2</button>`
          : `<button class="btn btn-sm btn-outline" onclick="openModal('engatar_b2', '${v.id}')">+ Engatar B2</button>`)
        : '';
      actionsHtml = `
        <button class="btn btn-sm btn-purple btn-flex" onclick="openModal('iniciar_viagem', '${v.id}')">Iniciar Viagem</button>
        ${bitremBtn}
        <button class="btn btn-sm btn-blue" onclick="openModal('descarregar', '${v.id}')">Descarregar</button>
      `;
    }
  } else {
    // em_viagem
    const tel = ensureUnitTelemetry(v, 'veiculo');
    const gpsTxt = tel?.enderecoAprox
      ? `${tel.enderecoAprox} • ${Math.round(tel.velocidadeKmh || 0)} km/h${tel.temperaturaC !== null && tel.temperaturaC !== undefined ? ` • ${tel.temperaturaC}°C` : ''}`
      : (v.localAtual || 'Em trânsito');
    bodyHtml = `
      <div class="info-line">${icon('box')} <span><strong>${escapeHtml(v.carga?.identificacao)}</strong>${v.carga?.volume ? ` • ${escapeHtml(v.carga.volume)}` : ''}</span></div>
      ${bitremLine}
      <div class="info-line info-row-muted">${icon('route')} <span>${escapeHtml(v.carga?.destino || 'Em rota')} • ${formatElapsed(v.carga?.saidaTimestamp)}</span></div>
      <div class="info-line info-row-muted" style="color:#0369a1;">${icon('pin')} <span>${escapeHtml(gpsTxt)}</span></div>
      <div class="info-line info-row-muted">
        ${icon('user')} <span>${v.categoria === 'Carreta' ? `${cavalo ? cavaloSpecLabel : '—'} • ` : ''}${motorista ? escapeHtml(motorista.nome) : 'Não informado'}</span>
      </div>
    `;
    actionsHtml = `
      <button class="btn btn-sm btn-blue btn-flex" onclick="openModal('descarregar', '${v.id}')">Descarregar</button>
      <button class="btn btn-sm btn-outline" onclick="openVehicleInMapa('veiculo', '${v.id}')" title="Ver posição em tempo real no Mapa">${icon('map', 12)} Mapa</button>
      <button class="btn btn-sm btn-outline" onclick="openModal('retornar_patio', '${v.id}')" title="Não descarregou no cliente e voltou carregada para o pátio">Pátio</button>
    `;
  }

  const solCardClass = pendingSolicitations.length ? 'has-solicit-alert' : '';

  return `
    <article class="fleet-card status-${v.status} ${highlightClass} ${solCardClass}" id="card-${v.id}">
      <div class="card-top">
        <div class="card-plate-wrap">
          <div class="card-plate">${escapeHtml(v.placa)}</div>
          <div class="card-subtipo">${escapeHtml(formatCarretaMeta(v))}</div>
        </div>
        <div class="card-top-badges">
          ${v.carga?.kanbanyPedido ? `<span class="badge badge-kanbany" title="Integrado com demanda Kanbany">Kanbany ${escapeHtml(v.carga.kanbanyPedido)}</span>` : ''}
          ${comprasAlertHtml}
          ${grAlertHtml}
          ${notifIconHtml}
          <span class="badge ${getCategoryBadgeClass(v.categoria)}">${escapeHtml(v.categoria)}${v.bitremPosicao ? ' ' + escapeHtml(v.bitremPosicao) : ''}</span>
        </div>
      </div>
      <div class="card-info-list">
        ${bodyHtml}
      </div>
      <div class="card-actions">
        ${actionsHtml}
      </div>
    </article>
  `;
}

function getSortedCompromissos(m) {
  return [...(m.compromissos || [])].sort((a, b) => (a.data || '9999').localeCompare(b.data || '9999'));
}

const PREPARADO_PRESETS = ['Câmeras 360°', 'Estribo', 'Escada', 'Telemetria', 'Trava Eletrônica', 'Sensor de Fadiga'];

function parsePreparadoList(detalhesStr) {
  return String(detalhesStr || '')
    .split(/[,;+•\n]/)
    .map(s => s.trim())
    .filter(Boolean);
}

function closeAllCardMenus() {
  closeUserDropdown();
  document.querySelectorAll('.card-menu-wrap.open').forEach(el => el.classList.remove('open'));
  document.querySelectorAll('.resource-card.menu-open, .resource-card.details-open, .resource-card.notif-open, .fleet-card.notif-open').forEach(el => {
    el.classList.remove('menu-open', 'details-open', 'notif-open');
  });
}

function toggleCardMenu(btn, e) {
  if (e) e.stopPropagation();
  const wrap = btn.closest('.card-menu-wrap');
  const card = btn.closest('.resource-card');
  const wasOpen = wrap && wrap.classList.contains('open');
  closeAllCardMenus();
  if (!wasOpen && wrap) {
    wrap.classList.add('open');
    if (card) card.classList.add('menu-open');
  }
}

function toggleCardDetails(trigger, e) {
  if (e) e.stopPropagation();
  const card = trigger.closest('.resource-card');
  if (!card) return;
  const wasOpen = card.classList.contains('details-open');
  closeAllCardMenus();
  if (!wasOpen) card.classList.add('details-open');
}

function renderHoverPopover(rows) {
  const valid = rows.filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '');
  if (!valid.length) return '';
  return `
    <div class="card-hover-popover" onclick="event.stopPropagation()">
      ${valid.map(([label, val]) => `
        <div class="hover-detail-row">
          <span class="hover-detail-label">${escapeHtml(label)}</span>
          <span class="hover-detail-val">${escapeHtml(val)}</span>
        </div>
      `).join('')}
    </div>
  `;
}

function renderCardMenu(items) {
  const cleanItems = items.filter(Boolean);
  if (!cleanItems.length) return '';
  return `
    <div class="card-menu-wrap">
      <button type="button" class="card-menu-btn" onclick="toggleCardMenu(this, event)" aria-label="Mais opções" title="Opções">
        ${icon('more', 15)}
      </button>
      <div class="card-menu-dropdown" onclick="event.stopPropagation()">
        ${cleanItems.map(it => {
          if (it.divider) return '<div class="card-menu-divider"></div>';
          return `<button type="button" class="card-menu-item ${it.danger ? 'danger' : ''}" onclick="closeAllCardMenus(); ${it.onClick}">${icon(it.iconName || 'edit', 13)} <span>${escapeHtml(it.label)}</span></button>`;
        }).join('')}
      </div>
    </div>
  `;
}

// Render Sub-painel Motoristas (Linkado ao Painel Principal)
function renderSubpainelMotoristas() {
  const list = state.motoristas.filter(m => {
    const eff = getEffectiveMotoristaStatus(m);
    if (subpanelFilter === 'disponivel' && eff !== 'disponivel') return false;
    if (subpanelFilter === 'em_viagem' && !['em_viagem', 'carregado'].includes(eff)) return false;
    if (subpanelFilter === 'folga' && eff !== 'folga') return false;
    if (subpanelFilter === 'ferias' && eff !== 'ferias') return false;
    if (!searchTerm) return true;
    const linked = getActiveVehicleForMotorista(m.id);
    const compText = (m.compromissos || []).map(c => c.descricao).join(' ');
    const hay = [m.nome, m.cnh, m.telefone, m.obs, compText, linked?.placa, linked?.carga?.identificacao, linked?.carga?.destino].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) return '<div class="empty-state">Nenhum motorista encontrado com os filtros atuais.</div>';

  return `
    <div class="subpanel-grid">
      ${list.map(m => {
        const eff = getEffectiveMotoristaStatus(m);
        const linked = getActiveVehicleForMotorista(m.id);
        const diasSemFolga = getDaysSince(m.ultimaFolgaEm);
        const sePendente = (state.solicitacoesEspeciais || []).find(se => se.motoristaId === m.id && se.status === 'pendente');

        let badgeClass = 'badge-green';
        let badgeText = 'Disponível';
        if (eff === 'em_viagem') { badgeClass = 'badge-purple'; badgeText = 'Em Viagem'; }
        else if (eff === 'carregado') { badgeClass = 'badge-blue'; badgeText = 'Carregado (Pátio)'; }
        else if (eff === 'folga') { badgeClass = 'badge-amber'; badgeText = 'Folga'; }
        else if (eff === 'ferias') { badgeClass = 'badge-cyan'; badgeText = 'Férias'; }

        const folgaPill = eff === 'ferias'
          ? `<span class="meta-pill ok">${icon('calendar', 12)} Em férias ${formatElapsed(m.feriasInicioEm)}</span>${m.feriasFimPrevista ? `<span class="meta-pill">Retorno ${escapeHtml(formatDateBR(m.feriasFimPrevista))}</span>` : ''}`
          : (eff === 'folga'
            ? `<span class="meta-pill ok">${icon('calendar', 12)} Em folga ${formatElapsed(m.folgaInicioEm || m.ultimaFolgaEm)}</span>`
            : `<span class="meta-pill ${diasSemFolga >= 14 ? 'warn' : ''}">${icon('calendar', 12)} ${diasSemFolga === 0 ? 'Folga hoje' : `${diasSemFolga}d sem folga`}</span>`);

        const tempoViagemPill = (linked && linked.status === 'em_viagem')
          ? `<span class="meta-pill">${icon('clock', 12)} Em Viagem ${formatElapsed(linked.carga?.saidaTimestamp)}</span>`
          : (linked && linked.status === 'carregada'
            ? `<span class="meta-pill">${icon('clock', 12)} Carregado ${formatElapsed(linked.carga?.carregadoTimestamp)}</span>`
            : '');

        const soloCavalo = !linked && eff === 'disponivel' ? getSoloCavaloForMotorista(m.id) : null;

        let linkedHtml = '';
        if (linked && linked.status !== 'vazia') {
          const boxClass = linked.status === 'em_viagem' ? 'purple' : '';
          linkedHtml = `
            <div class="linked-panel-box ${boxClass}">
              <div class="linked-title">
                <span class="info-line">${icon('link', 12)} ${escapeHtml(formatVehicleSummary(linked))}</span>
                <button class="linked-link-btn" onclick="jumpToPanelCard('${linked.id}')">Ver →</button>
              </div>
              <div>${escapeHtml(linked.carga?.identificacao)} • <strong>${escapeHtml(linked.carga?.volume)}</strong>${linked.carga?.destino ? ' → ' + escapeHtml(linked.carga.destino) : ''}</div>
              <div class="info-row-muted">Carregado há ${formatElapsed(linked.carga?.carregadoTimestamp)}</div>
            </div>
          `;
        } else if (linked && linked.status === 'vazia') {
          linkedHtml = `
            <div class="linked-panel-box green">
              <div class="linked-title">
                <span class="info-line">${icon('link', 12)} ${escapeHtml(formatVehicleSummary(linked))}</span>
                <button class="linked-link-btn" onclick="jumpToPanelCard('${linked.id}')">Ver →</button>
              </div>
              <div class="info-line">${icon('pin', 12)} ${escapeHtml(linked.localAtual)}</div>
            </div>
          `;
        } else if (soloCavalo) {
          linkedHtml = `
            <div class="linked-panel-box green">
              <div class="linked-title">
                <span class="info-line">${icon('truck', 12)} Cavalo ${escapeHtml(soloCavalo.placa)}</span>
                <button class="linked-link-btn" onclick="desatrelarCavaloMotorista('${soloCavalo.id}')">Desatrelar</button>
              </div>
              <div class="info-row-muted">Cavalo solo (sem carreta)</div>
            </div>
          `;
        } else if (eff === 'folga' || eff === 'ferias') {
          const awayTxt = eff === 'ferias'
            ? `Em férias${m.feriasFimPrevista ? ` • retorno previsto ${formatDateBR(m.feriasFimPrevista)}` : ''}`
            : 'Em folga no momento';
          linkedHtml = `
            <div class="info-row-muted">${escapeHtml(awayTxt)}</div>
            ${sePendente ? `
              <div class="linked-panel-box" style="margin-top:6px;">
                <div class="linked-title">
                  <span class="info-line">${icon('alert', 12)} Solicitação Especial (${escapeHtml(sePendente.numero)})</span>
                  <button class="linked-link-btn" onclick="switchView('solicitacoes_especiais')">Gestão →</button>
                </div>
                <div class="info-row-muted">Aguardando aprovação da Gestão</div>
              </div>
            ` : ''}
          `;
        } else {
          linkedHtml = `<div class="info-row-muted">Pronto para viagem • Sem cavalo / carga</div>`;
        }

        const compromissos = getSortedCompromissos(m);
        const agendaBoxHtml = compromissos.length ? `
          <div class="obs-alert-box">
            ${compromissos.map(cp => `
              <div class="info-line">${icon('calendar', 12)} <span><strong>${cp.data ? formatDateBR(cp.data) + ': ' : ''}</strong>${escapeHtml(cp.descricao)}</span></div>
            `).join('')}
          </div>
        ` : '';

        const hoverPopover = renderHoverPopover([
          ['CNH', `Categoria ${m.cnh}`],
          ['Telefone', m.telefone || 'Não informado'],
          ['Obs', m.obs]
        ]);

        const menuHtml = renderCardMenu([
          (eff === 'disponivel' && !soloCavalo && canDriverOperateVehicle(m, 'Cavalo') && state.cavalos.length > 0) ? { label: 'Atrelar Cavalo', iconName: 'truck', onClick: `openModal('atrelar_cavalo', '${m.id}')` } : null,
          soloCavalo ? { label: `Desatrelar Cavalo (${soloCavalo.placa})`, iconName: 'link', onClick: `desatrelarCavaloMotorista('${soloCavalo.id}')` } : null,
          { label: 'Histórico (Folgas / Férias / Viagens)', iconName: 'history', onClick: `openDriverHistoryModal('${m.id}')` },
          { label: 'Editar / Agenda', iconName: 'edit', onClick: `openModal('editar_motorista', '${m.id}')` },
          (!linked || linked.status === 'vazia') && eff !== 'ferias' ? { label: eff === 'folga' ? 'Marcar Disponível' : 'Colocar em Folga', iconName: 'calendar', onClick: `openModal('confirmar_folga', '${m.id}')` } : null,
          (!linked || linked.status === 'vazia') && eff !== 'folga' ? { label: eff === 'ferias' ? 'Encerrar Férias' : 'Colocar em Férias', iconName: 'calendar', onClick: `openModal('confirmar_ferias', '${m.id}')` } : null,
          (eff === 'folga' || eff === 'ferias') && canEditSector('frota') ? { label: 'Solicitação Especial (Gestão)', iconName: 'alert', onClick: `openModal('nova_solicitacao_especial', '${m.id}')` } : null,
          { divider: true },
          { label: 'Excluir Motorista', iconName: 'trash', danger: true, onClick: `deleteMotorista('${m.id}')` }
        ]);

        const tileClass = eff === 'em_viagem' ? 'purple' : (eff === 'folga' ? 'amber' : (eff === 'ferias' ? 'cyan' : (eff === 'disponivel' ? 'green' : '')));
        const mGr = getDriverGrReadiness(m);
        const mGrAlertHtml = mGr.level !== 'apto'
          ? renderGrAlertTrigger([{ sourceLabel: m.nome, level: mGr.level, label: mGr.label, reasons: mGr.reasons }])
          : '';

        return `
          <article class="resource-card">
            <div>
              <div class="resource-header">
                <div class="resource-title-group">
                  <div class="icon-tile ${tileClass}">${icon('user', 16)}</div>
                  <div class="resource-title-trigger" onclick="toggleCardDetails(this, event)" title="Passe o mouse ou clique para ver CNH e telefone">
                    <div class="resource-name"><span class="resource-name-text">${escapeHtml(m.nome)}</span></div>
                    ${hoverPopover}
                  </div>
                </div>
                <div class="card-header-right">
                  ${mGrAlertHtml}
                  <span class="badge ${badgeClass}">${badgeText}</span>
                  ${menuHtml}
                </div>
              </div>
              <div class="meta-pills-row">
                ${folgaPill}
                ${tempoViagemPill}
              </div>
            </div>
            ${agendaBoxHtml}
            ${linkedHtml}
          </article>
        `;
      }).join('')}
    </div>
  `;
}

// Helper compartilhado para renderizar bloco linkado ao Painel Principal
function renderVehicleLinkedPanelBox(v, titleText = 'Painel Principal') {
  if (!isVisibleInPainelPrincipal(v)) {
    return `
      <div class="linked-panel-box amber">
        <div class="linked-title">
          <span class="info-line">${icon('wrench', 12)} Fora do Painel Principal (Manutenção)</span>
        </div>
        <div class="info-line">${icon('pin', 12)} ${escapeHtml(v.localAtual || 'Oficina')}</div>
        <div class="info-row-muted">Oculto no Painel Principal para não confundir. Clique em "Liberar" ao retornar.</div>
      </div>
    `;
  }

  const cavalo = v.cavaloId ? getCavaloById(v.cavaloId) : null;
  const mot = v.motoristaId ? getMotoristaById(v.motoristaId) : null;
  const boxClass = v.status === 'vazia' ? 'green' : (v.status === 'em_viagem' ? 'purple' : '');

  return `
    <div class="linked-panel-box ${boxClass}">
      <div class="linked-title">
        <span class="info-line">${icon('link', 12)} ${titleText}</span>
        <button class="linked-link-btn" onclick="jumpToPanelCard('${v.id}')">Ver →</button>
      </div>
      ${v.status === 'vazia'
        ? `<div class="info-line">${icon('pin', 12)} ${escapeHtml(v.localAtual)}</div>`
        : `
          <div>${escapeHtml(v.carga?.identificacao)}${v.carga?.volume ? ` • <strong>${escapeHtml(v.carga.volume)}</strong>` : ''}${v.carga?.destino ? ' → ' + escapeHtml(v.carga.destino) : ''}</div>
          <div class="info-row-muted">Carregado há ${formatElapsed(v.carga?.carregadoTimestamp)}${v.status === 'em_viagem' ? ` • Viagem há ${formatElapsed(v.carga?.saidaTimestamp)}` : ''}</div>
        `
      }
      ${(cavalo || mot) ? `<div class="info-line info-row-muted">${cavalo ? `${icon('truck', 12)} ${escapeHtml(cavalo.placa)}` : ''}${cavalo && mot ? ' • ' : ''}${mot ? `${icon('user', 12)} ${escapeHtml(mot.nome)}` : ''}</div>` : ''}
    </div>
  `;
}

function renderCargoUnitSubpanelCard(v, showCategoryBadge = true) {
  let badgeClass = 'badge-green';
  let badgeText = getStatusLabel(v.status);
  if (v.status === 'vazia' && v.manutencao) {
    badgeClass = 'badge-amber';
    badgeText = 'Manutenção';
  } else if (v.status === 'carregada') {
    badgeClass = 'badge-blue';
  } else if (v.status === 'em_viagem') {
    badgeClass = 'badge-purple';
  }

  const docInfo = getDocExpirationInfo(v.docVencimento);
  const bauTag = v.tipoBau === 'Baú Blindado'
    ? ` <span class="badge badge-purple">Blindado</span>`
    : (v.tipoBau === 'Baú Frigorífico' ? ` <span class="badge badge-cyan">Frigorífico</span>` : '');

  const hoverPopover = renderHoverPopover([
    ['Marca / Modelo', v.subtipo],
    (v.tipoBau || v.categoria === 'Carreta') ? ['Tipo de Baú', v.tipoBau || 'Baú Convencional'] : null,
    ['Obs', v.obs]
  ].filter(Boolean));

  const sol = v.solicitacaoManutencao;
  const hasPendingSol = !(v.status === 'vazia' && v.manutencao) && Boolean(sol);

  const menuHtml = renderCardMenu([
    { label: 'Editar / Doc', iconName: 'edit', onClick: `openModal('editar_veiculo', '${v.id}')` },
    { label: 'Histórico Manutenção', iconName: 'history', onClick: `openMaintenanceHistoryModal('veiculo', '${v.id}')` },
    v.status === 'vazia' ? { label: v.manutencao ? 'Liberar da Manutenção' : (hasPendingSol ? 'Enviar p/ Manutenção (Solicitada)' : 'Enviar p/ Manutenção'), iconName: 'wrench', onClick: `toggleVeiculoManutencao('${v.id}')` } : null,
    { divider: true },
    { label: `Excluir ${v.categoria}`, iconName: 'trash', danger: true, onClick: `deleteVehicle('${v.id}')` }
  ]);

  const semManutInfo = getDaysWithoutMaintenanceInfo(v);
  const subNotifHtml = hasPendingSol
    ? renderMaintNotifTrigger([{ kind: 'veiculo', unit: v, sourceLabel: `${v.categoria} ${v.placa}`, req: sol }])
    : '';
  const vGr = getVehicleGrReadiness(v, 'veiculo');
  const vGrAlertHtml = vGr.level !== 'apto'
    ? renderGrAlertTrigger([{ sourceLabel: `${v.categoria} ${v.placa}`, level: vGr.level, label: vGr.label, reasons: vGr.reasons }])
    : '';

  return `
    <article class="resource-card ${hasPendingSol ? 'has-solicit-alert' : ''}">
      <div>
        <div class="resource-header">
          <div class="resource-title-group">
            <div class="resource-title-trigger" onclick="toggleCardDetails(this, event)" title="Passe o mouse ou clique para ver marca/modelo">
              <div class="resource-name"><span class="resource-name-text">${escapeHtml(v.placa)}</span> ${showCategoryBadge ? `<span class="badge ${getCategoryBadgeClass(v.categoria)}">${escapeHtml(v.categoria)}</span>` : ''}${v.bitremPosicao ? ` <span class="badge badge-purple">Bitrem ${escapeHtml(v.bitremPosicao)}</span>` : ''}${bauTag}</div>
              ${hoverPopover}
            </div>
          </div>
          <div class="card-header-right">
            ${vGrAlertHtml}
            ${subNotifHtml}
            <span class="badge ${badgeClass}">${badgeText}</span>
            ${menuHtml}
          </div>
        </div>
        <div class="meta-pills-row">
          <span class="meta-pill ${docInfo.pillClass}">${icon('file', 12)} ${escapeHtml(docInfo.text)}</span>
          ${v.status === 'em_viagem' ? `<span class="meta-pill">${icon('clock', 12)} Em Viagem ${formatElapsed(v.carga?.saidaTimestamp)}</span>` : ''}
          ${v.status === 'carregada' ? `<span class="meta-pill">${icon('clock', 12)} Carregado ${formatElapsed(v.carga?.carregadoTimestamp)}</span>` : ''}
          ${v.status === 'vazia' && v.manutencao ? `<span class="meta-pill warn">${icon('wrench', 12)} ${formatElapsed(v.manutencaoDesde)}</span>` : ''}
          ${!(v.status === 'vazia' && v.manutencao) && semManutInfo.days !== null ? `<span class="meta-pill ${semManutInfo.pillClass}">${icon('wrench', 12)} ${semManutInfo.text}</span>` : ''}
        </div>
      </div>
      ${renderVehicleLinkedPanelBox(v, 'Painel Principal')}
    </article>
  `;
}

// Render Sub-painel Cavalos / Trucks / 3/4 / Fiorino (Linkado ao Painel Principal)
function renderSubpainelCavalos() {
  const cavalosItems = state.cavalos.map(c => ({ tipo: 'Cavalo', cavalo: c }));
  const motorizadosCarga = state.veiculosCarga
    .filter(v => MOTORIZED_CARGO_CATEGORIES.includes(v.categoria))
    .map(v => ({ tipo: v.categoria, veiculo: v }));

  const allItems = [...cavalosItems, ...motorizadosCarga].filter(item => {
    if (subpanelFilter === 'manutencao') {
      const inManut = item.tipo === 'Cavalo'
        ? item.cavalo.status === 'manutencao'
        : (item.veiculo.status === 'vazia' && item.veiculo.manutencao);
      if (!inManut) return false;
    } else if (subpanelFilter === 'solicitada') {
      const hasSol = item.tipo === 'Cavalo'
        ? (item.cavalo.status !== 'manutencao' && Boolean(item.cavalo.solicitacaoManutencao))
        : (!(item.veiculo.status === 'vazia' && item.veiculo.manutencao) && Boolean(item.veiculo.solicitacaoManutencao));
      if (!hasSol) return false;
    } else if (subpanelFilter !== 'todos' && item.tipo !== subpanelFilter) {
      return false;
    }
    if (!searchTerm) return true;
    if (item.tipo === 'Cavalo') {
      const c = item.cavalo;
      const linked = getActiveVehicleForCavalo(c.id);
      const hay = ['cavalo', c.placa, c.modelo, c.especificacao, c.detalhesPreparado, c.obs, linked?.placa, linked?.carga?.identificacao].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(searchTerm);
    }
    const v = item.veiculo;
    const mot = v.motoristaId ? getMotoristaById(v.motoristaId) : null;
    const hay = [v.categoria, v.tipoBau, v.placa, v.subtipo, v.localAtual, v.obs, v.carga?.identificacao, mot?.nome].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!allItems.length) return '<div class="empty-state">Nenhum Cavalo, Truck, 3/4 ou Fiorino encontrado.</div>';

  return `
    <div class="subpanel-grid">
      ${allItems.map(item => {
        if (item.tipo === 'Cavalo') {
          const c = item.cavalo;
          const eff = getEffectiveCavaloStatus(c);
          const linked = getActiveVehicleForCavalo(c.id);
          const docInfo = getDocExpirationInfo(c.docVencimento);

          let badgeClass = 'badge-green';
          let badgeText = 'Disponível';
          if (eff === 'em_viagem') { badgeClass = 'badge-purple'; badgeText = 'Em Viagem'; }
          else if (eff === 'engatado') { badgeClass = 'badge-blue'; badgeText = 'Engatado'; }
          else if (eff === 'manutencao') { badgeClass = 'badge-amber'; badgeText = 'Manutenção'; }

          const soloMot = (!linked && eff !== 'manutencao' && c.motoristaId) ? getMotoristaById(c.motoristaId) : null;
          let linkedHtml = '';
          if (linked) {
            linkedHtml = renderVehicleLinkedPanelBox(linked, `Puxando Carreta ${escapeHtml(linked.placa)}`);
          } else if (eff === 'manutencao') {
            linkedHtml = `<div class="info-row-muted">Cavalo em manutenção / indisponível</div>`;
          } else if (soloMot) {
            linkedHtml = `
              <div class="linked-panel-box green">
                <div class="linked-title">
                  <span class="info-line">${icon('user', 12)} Motorista: ${escapeHtml(soloMot.nome)}</span>
                  <button class="linked-link-btn" onclick="desatrelarCavaloMotorista('${c.id}')">Desatrelar</button>
                </div>
                <div class="info-row-muted">Cavalo solo (sem carreta engatada)</div>
              </div>
            `;
          } else {
            linkedHtml = `<div class="info-row-muted">Cavalo livre no pátio, sem carreta engatada</div>`;
          }

          let specTag = '';
          if (c.especificacao === 'Preparado') {
            specTag = ` <button type="button" class="badge badge-blue badge-preparado-btn" onclick="event.stopPropagation(); closeAllCardMenus(); openModal('ver_preparado', '${c.id}')" title="Clique para ver especificações">${icon('info', 11)} Preparado</button>`;
          } else if (c.especificacao === 'Blindado') {
            specTag = ` <span class="badge badge-purple">Blindado</span>`;
          }

          const hoverPopover = renderHoverPopover([
            ['Marca / Modelo', c.modelo],
            ['Tipo', c.especificacao || 'Convencional'],
            ['Obs', c.obs]
          ]);

          const cavSemManut = getDaysWithoutMaintenanceInfo(c);
          const cavSol = c.solicitacaoManutencao;
          const cavHasSol = eff !== 'manutencao' && Boolean(cavSol);

          const menuHtml = renderCardMenu([
            c.especificacao === 'Preparado' ? { label: 'Ver Especificações', iconName: 'info', onClick: `openModal('ver_preparado', '${c.id}')` } : null,
            { label: 'Editar / Doc', iconName: 'edit', onClick: `openModal('editar_cavalo', '${c.id}')` },
            { label: 'Histórico Manutenção', iconName: 'history', onClick: `openMaintenanceHistoryModal('cavalo', '${c.id}')` },
            !linked ? { label: eff === 'manutencao' ? 'Liberar da Manutenção' : (cavHasSol ? 'Enviar p/ Manutenção (Solicitada)' : 'Enviar p/ Manutenção'), iconName: 'wrench', onClick: `toggleCavaloManutencao('${c.id}')` } : null,
            { divider: true },
            { label: 'Excluir Cavalo', iconName: 'trash', danger: true, onClick: `deleteCavalo('${c.id}')` }
          ]);

          const cavNotifHtml = cavHasSol
            ? renderMaintNotifTrigger([{ kind: 'cavalo', unit: c, sourceLabel: `Cavalo ${c.placa}`, req: cavSol }])
            : '';
          const cGr = getVehicleGrReadiness(c, 'cavalo');
          const cGrAlertHtml = cGr.level !== 'apto'
            ? renderGrAlertTrigger([{ sourceLabel: `Cavalo ${c.placa}`, level: cGr.level, label: cGr.label, reasons: cGr.reasons }])
            : '';

          return `
            <article class="resource-card ${cavHasSol ? 'has-solicit-alert' : ''}">
              <div>
                <div class="resource-header">
                  <div class="resource-title-group">
                    <div class="resource-title-trigger" onclick="toggleCardDetails(this, event)" title="Passe o mouse ou clique para ver marca/modelo">
                      <div class="resource-name"><span class="resource-name-text">${escapeHtml(c.placa)}</span> <span class="badge badge-gray">Cavalo</span>${specTag}</div>
                      ${hoverPopover}
                    </div>
                  </div>
                  <div class="card-header-right">
                    ${cGrAlertHtml}
                    ${cavNotifHtml}
                    <span class="badge ${badgeClass}">${badgeText}</span>
                    ${menuHtml}
                  </div>
                </div>
                <div class="meta-pills-row">
                  <span class="meta-pill ${docInfo.pillClass}">${icon('file', 12)} ${escapeHtml(docInfo.text)}</span>
                  ${eff === 'manutencao' ? `<span class="meta-pill warn">${icon('wrench', 12)} ${formatElapsed(c.manutencaoDesde)}</span>` : ''}
                  ${eff !== 'manutencao' && cavSemManut.days !== null ? `<span class="meta-pill ${cavSemManut.pillClass}">${icon('wrench', 12)} ${cavSemManut.text}</span>` : ''}
                  ${linked && linked.status === 'em_viagem' ? `<span class="meta-pill">${icon('clock', 12)} Em Viagem ${formatElapsed(linked.carga?.saidaTimestamp)}</span>` : ''}
                  ${linked && linked.status === 'carregada' ? `<span class="meta-pill">${icon('clock', 12)} Carregado ${formatElapsed(linked.carga?.carregadoTimestamp)}</span>` : ''}
                </div>
              </div>
              ${linkedHtml}
            </article>
          `;
        }

        return renderCargoUnitSubpanelCard(item.veiculo, true);
      }).join('')}
    </div>
  `;
}

// Render Sub-painel Carretas (Linkado ao Painel Principal)
function renderSubpainelEquipamentos() {
  const list = state.veiculosCarga.filter(v => {
    if (v.categoria !== 'Carreta') return false;
    if (subpanelFilter === 'manutencao' && !(v.status === 'vazia' && v.manutencao)) return false;
    if (subpanelFilter === 'solicitada' && (v.manutencao || !v.solicitacaoManutencao)) return false;
    if (subpanelFilter === 'vazia' && !(v.status === 'vazia' && !v.manutencao)) return false;
    if (!['todos', 'vazia', 'manutencao', 'solicitada'].includes(subpanelFilter) && v.status !== subpanelFilter) return false;
    if (!searchTerm) return true;
    const hay = [v.placa, v.subtipo, v.localAtual, v.obs, v.carga?.identificacao].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) return '<div class="empty-state">Nenhuma carreta encontrada.</div>';

  return `
    <div class="subpanel-grid">
      ${list.map(v => renderCargoUnitSubpanelCard(v, false)).join('')}
    </div>
  `;
}

function cancelarSolicitacaoEspecial(seId) {
  if (!canEditSector('frota')) {
    showToast('Sem permissão para cancelar solicitações operacionais.');
    return;
  }
  const se = (state.solicitacoesEspeciais || []).find(x => x.id === seId);
  if (!se || se.status !== 'pendente') return;
  const login = getCurrentUser() || 'Operador';
  se.status = 'cancelada';
  se.decididoEm = new Date().toISOString();
  se.decididoPor = login;
  se.decisaoObs = 'Solicitação cancelada pela operação';

  recordHistorico({
    tipo: 'especial',
    acao: `Solicitação ${se.numero} Cancelada`,
    motorista: se.motoristaNome,
    veiculo: se.veiculoLabel || '',
    obs: se.motivo || ''
  });

  saveState();
  renderAll();
  showToast(`Solicitação ${se.numero} cancelada.`);
}

function renderSolicitacoesEspeciais() {
  const canApprove = canApproveGestao();
  const canCreate = canEditSector('frota');
  const all = [...(state.solicitacoesEspeciais || [])].sort((a, b) => {
    if ((a.status === 'pendente') !== (b.status === 'pendente')) return a.status === 'pendente' ? -1 : 1;
    return new Date(b.solicitadoEm).getTime() - new Date(a.solicitadoEm).getTime();
  });

  const list = all.filter(se => {
    if (subpanelFilter === 'pendente' && se.status !== 'pendente') return false;
    if (subpanelFilter === 'aprovada' && se.status !== 'aprovada') return false;
    if (subpanelFilter === 'recusada' && se.status !== 'recusada' && se.status !== 'cancelada') return false;
    if (!searchTerm) return true;
    const hay = [se.numero, se.motoristaNome, se.statusOrigem, se.motivo, se.veiculoLabel, se.solicitadoPor, se.decididoPor].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  const infoBanner = `
    <div class="alert-info" style="margin-bottom:14px; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
      <div>
        <strong>Fluxo de Aprovação da Gestão:</strong> Quando um motorista estiver em <strong>Folga</strong> ou <strong>Férias</strong> e a operação precisar convocá-lo com urgência, registre a solicitação especial. Somente usuários com perfil <strong>Gestão Operacional (@gestor)</strong> ou <strong>Admin</strong> podem aprovar ou recusar.
      </div>
      ${canApprove
        ? '<span class="badge badge-green">Seu perfil possui alçada de aprovação da Gestão</span>'
        : '<span class="badge badge-amber">Seu perfil pode abrir pedidos — aprovação requer Gestão/Admin</span>'}
    </div>
  `;

  if (!list.length) {
    return `${infoBanner}<div class="empty-state">Nenhuma solicitação especial encontrada com os filtros atuais.</div>`;
  }

  return `
    ${infoBanner}
    <div class="se-grid">
      ${list.map(se => {
        const mot = getMotoristaById(se.motoristaId);
        const eff = mot ? getEffectiveMotoristaStatus(mot) : se.statusOrigem;
        const origBadge = se.statusOrigem === 'ferias'
          ? '<span class="badge badge-cyan">Em Férias</span>'
          : '<span class="badge badge-amber">Em Folga</span>';
        const statusMap = {
          pendente: ['badge-amber', 'Aguardando Gestão'],
          aprovada: ['badge-green', 'Aprovada pela Gestão'],
          recusada: ['badge-red', 'Recusada'],
          cancelada: ['badge-gray', 'Cancelada']
        };
        const [stCls, stTxt] = statusMap[se.status] || statusMap.pendente;
        const urgTxt = se.urgencia === 'alta' ? 'Urgente' : (se.urgencia === 'media' ? 'Prioritária' : 'Normal');
        const currentMotTxt = mot
          ? (eff === 'ferias' ? 'Férias' : (eff === 'folga' ? 'Folga' : (eff === 'em_viagem' ? 'Em Viagem' : (eff === 'carregado' ? 'Carregado' : 'Disponível'))))
          : 'Cadastro removido';

        return `
          <article class="se-card se-${escapeHtml(se.status)}">
            <div class="se-card-head">
              <div>
                <div style="font-size:11.5px;font-weight:700;color:#64748b;letter-spacing:0.03em;">${escapeHtml(se.numero)} • ${escapeHtml(formatDateTimeBR(se.solicitadoEm))}</div>
                <div style="font-size:15px;font-weight:800;color:var(--text-main);margin-top:2px;">${escapeHtml(se.motoristaNome)}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                ${origBadge}
                <span class="badge ${stCls}">${stTxt}</span>
              </div>
            </div>

            <div class="meta-pills-row">
              <span class="meta-pill">${icon('user', 12)} Solicitante: <strong>@${escapeHtml(se.solicitadoPor || 'operador')}</strong></span>
              <span class="meta-pill ${se.urgencia === 'alta' ? 'danger' : ''}">${icon('alert', 12)} ${urgTxt}</span>
              ${se.veiculoLabel ? `<span class="meta-pill">${icon('truck', 12)} ${escapeHtml(se.veiculoLabel)}</span>` : ''}
              <span class="meta-pill">Status atual: <strong>${escapeHtml(currentMotTxt)}</strong></span>
            </div>

            <div class="se-motivo-box">
              <strong>Motivo operacional:</strong> ${escapeHtml(se.motivo || 'Não detalhado')}
            </div>

            ${se.status !== 'pendente' ? `
              <div class="se-decision-box ${se.status === 'recusada' ? 'recusada' : ''}">
                <strong>${se.status === 'aprovada' ? 'Aprovada' : (se.status === 'recusada' ? 'Recusada' : 'Cancelada')}</strong> por <strong>@${escapeHtml(se.decididoPor || 'gestao')}</strong>${se.decididoEm ? ` em ${escapeHtml(formatDateTimeBR(se.decididoEm))}` : ''}${se.decisaoObs ? ` — ${escapeHtml(se.decisaoObs)}` : ''}
              </div>
            ` : ''}

            ${se.status === 'pendente' ? `
              <div class="se-actions-bar">
                ${canCreate ? `<button type="button" class="btn btn-sm btn-outline" onclick="cancelarSolicitacaoEspecial('${se.id}')">Cancelar Pedido</button>` : ''}
                ${canApprove ? `
                  <button type="button" class="btn btn-sm btn-outline" style="color:var(--red);border-color:rgba(220,38,38,0.35);" onclick="openModal('decidir_solicitacao_especial', 'recusar:${se.id}')">✕ Recusar</button>
                  <button type="button" class="btn btn-sm btn-primary" onclick="openModal('decidir_solicitacao_especial', 'aprovar:${se.id}')">✓ Aprovar (Gestão)</button>
                ` : `<span class="meta-pill warn">${icon('shield', 12)} Aguardando Gestão/Admin aprovar</span>`}
              </div>
            ` : ''}
          </article>
        `;
      }).join('')}
    </div>
  `;
}

// Render Sub-painel Histórico
function renderHistorico() {
  const list = (state.historico || []).filter(h => {
    const isAusencia = h.tipo === 'folga' || h.tipo === 'ferias';
    if (subpanelFilter === 'folga' && !isAusencia) return false;
    if (subpanelFilter === 'operacao' && isAusencia) return false;
    if (!searchTerm) return true;
    const hay = [h.acao, h.motorista, h.veiculo, h.carga, h.localDescarga, h.usuario, h.obs, h.data].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) return '<div class="empty-state">Nenhum registro no histórico ainda.</div>';

  return `
    <section class="history-panel">
      <div class="history-list">
        ${list.map(h => {
          if (h.tipo === 'folga' || h.tipo === 'ferias') {
            const isEntering = h.acao === 'Colocado em Folga' || h.acao === 'Colocado em Férias';
            const enterBadge = h.tipo === 'ferias' ? 'badge-cyan' : 'badge-amber';
            const enterTile = h.tipo === 'ferias' ? 'cyan' : 'amber';
            return `
              <div class="history-item">
                <div class="history-left">
                  <div class="icon-tile ${isEntering ? enterTile : 'green'}">${icon('calendar', 15)}</div>
                  <div>
                    <div class="history-title">${escapeHtml(h.motorista)} — ${escapeHtml(h.acao)}</div>
                    <div class="history-meta">${escapeHtml(h.data)}${h.obs ? ' • ' + escapeHtml(h.obs) : ''}</div>
                  </div>
                </div>
                <div class="history-right">
                  <span class="badge ${isEntering ? enterBadge : 'badge-green'}">${escapeHtml(h.acao)}</span>
                  <span class="meta-pill">${icon('user', 12)} Login: <strong>${escapeHtml(h.usuario || 'Não informado')}</strong></span>
                </div>
              </div>
            `;
          }

          if (h.tipo === 'especial') {
            const isApproved = /Aprovada/i.test(h.acao || '');
            const isRejected = /Recusada|Cancelada/i.test(h.acao || '');
            const tileCls = isApproved ? 'green' : (isRejected ? 'red' : 'amber');
            const badgeCls = isApproved ? 'badge-green' : (isRejected ? 'badge-red' : 'badge-amber');
            return `
              <div class="history-item">
                <div class="history-left">
                  <div class="icon-tile ${tileCls}">${icon('shield', 15)}</div>
                  <div>
                    <div class="history-title">${escapeHtml(h.motorista || '')} — ${escapeHtml(h.acao)}${h.veiculo ? ' • ' + escapeHtml(h.veiculo) : ''}</div>
                    <div class="history-meta">${escapeHtml(h.data)}${h.obs ? ' • ' + escapeHtml(h.obs) : ''}</div>
                  </div>
                </div>
                <div class="history-right">
                  <span class="badge ${badgeCls}">${escapeHtml(h.acao)}</span>
                  <span class="meta-pill">${icon('user', 12)} Login: <strong>${escapeHtml(h.usuario || 'Operador')}</strong></span>
                </div>
              </div>
            `;
          }

          if (h.tipo === 'cadastro') {
            return `
              <div class="history-item">
                <div class="history-left">
                  <div class="icon-tile red">${icon('trash', 15)}</div>
                  <div>
                    <div class="history-title">${escapeHtml(h.veiculo || h.motorista || '')} — ${escapeHtml(h.acao)}</div>
                    <div class="history-meta">${escapeHtml(h.data)}${h.obs ? ' • ' + escapeHtml(h.obs) : ''}</div>
                  </div>
                </div>
                <div class="history-right">
                  <span class="badge badge-amber">${escapeHtml(h.acao)}</span>
                  <span class="meta-pill">${icon('user', 12)} Login: <strong>${escapeHtml(h.usuario || 'Operador')}</strong></span>
                </div>
              </div>
            `;
          }

          if (h.tipo === 'manutencao') {
            const isLiberado = h.acao === 'Liberado da Manutenção';
            return `
              <div class="history-item">
                <div class="history-left">
                  <div class="icon-tile ${isLiberado ? 'green' : 'amber'}">${icon('wrench', 15)}</div>
                  <div>
                    <div class="history-title">${escapeHtml(h.veiculo || '')} — ${escapeHtml(h.acao)}</div>
                    <div class="history-meta">${escapeHtml(h.data)}${h.obs ? ' • ' + escapeHtml(h.obs) : ''}</div>
                  </div>
                </div>
                <div class="history-right">
                  <span class="badge ${isLiberado ? 'badge-green' : 'badge-amber'}">${escapeHtml(h.acao)}</span>
                  <span class="meta-pill">${icon('user', 12)} Login: <strong>${escapeHtml(h.usuario || 'Operador')}</strong></span>
                </div>
              </div>
            `;
          }

          if (h.tipo === 'retorno_patio') {
            return `
              <div class="history-item">
                <div class="history-left">
                  <div class="icon-tile amber">${icon('pin', 15)}</div>
                  <div>
                    <div class="history-title">${escapeHtml(h.veiculo)} — Voltou carregada em ${escapeHtml(h.localDescarga)}</div>
                    <div class="history-meta">${escapeHtml(h.data)} • ${escapeHtml(h.carga)}${h.volume ? ' (' + escapeHtml(h.volume) + ')' : ''}${h.obs ? ' • ' + escapeHtml(h.obs) : ''}</div>
                  </div>
                </div>
                <div class="history-right">
                  <span class="badge badge-amber">Carregada no Pátio</span>
                  <span class="meta-pill">${icon('user', 12)} Login: <strong>${escapeHtml(h.usuario || 'Operador')}</strong></span>
                </div>
              </div>
            `;
          }

          return `
            <div class="history-item">
              <div class="history-left">
                <div class="icon-tile">${icon('box', 15)}</div>
                <div>
                  <div class="history-title">${escapeHtml(h.veiculo)} — Descarga em ${escapeHtml(h.localDescarga)}</div>
                  <div class="history-meta">${escapeHtml(h.data)} • ${escapeHtml(h.carga)}${h.volume ? ' (' + escapeHtml(h.volume) + ')' : ''}</div>
                </div>
              </div>
              <div class="history-right">
                <span class="badge badge-blue">Descarga</span>
                <span class="meta-pill">${icon('user', 12)} Login: <strong>${escapeHtml(h.usuario || 'Operador')}</strong></span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

// =========================================================
// RENDERIZAÇÃO DO MÓDULO MANUTENÇÃO
// =========================================================

function renderManutencaoPainel() {
  const list = getAllMaintenanceEntries().filter(e => {
    if (!e.inMaintenance) return false;
    if (subpanelFilter === 'Cavalo' && e.categoria !== 'Cavalo') return false;
    if (subpanelFilter === 'motorizados' && !MOTORIZED_CARGO_CATEGORIES.includes(e.categoria)) return false;
    if (subpanelFilter === 'Carreta' && e.categoria !== 'Carreta') return false;
    if (!searchTerm) return true;
    const hay = [
      e.categoria, e.placa, e.modelo,
      e.manutencaoAtiva?.motivo, e.manutencaoAtiva?.solicitadoPor, e.unit.obs
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  const chartsHtml = renderManutencaoCharts();
  if (!list.length) {
    return `${chartsHtml}<div class="empty-state">Nenhum veículo em manutenção com os filtros atuais.</div>`;
  }

  return `
    ${chartsHtml}
    <div class="subpanel-grid">
      ${list.map(entry => {
        const { kind, unit, categoria, placa, modelo } = entry;
        const active = entry.manutencaoAtiva || {
          entradaEm: unit.manutencaoDesde || new Date().toISOString(),
          motivo: unit.obs || 'Manutenção em oficina',
          prazoConclusao: '',
          solicitadaEm: null,
          esperaMs: 0,
          diasSemManutAntes: null,
          tipoEntrada: 'direta',
          servicos: []
        };
        const docInfo = getDocExpirationInfo(unit.docVencimento);
        const deadlineInfo = getDeadlineStatusInfo(active.prazoConclusao);
        const svcSummary = getServicesSummary(active.servicos);
        const tipoLabel = (active.tipoManutencao || '').trim() || (active.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');
        const infoIconHtml = renderMaintInfoTrigger(unit, kind, active, docInfo);
        const comprasIconHtml = renderUnitComprasAlertTrigger(kind, unit.id);
        const servicesCardHtml = renderExposedCardServices(kind, unit.id, active, false);

        const menuHtml = renderCardMenu([
          { label: svcSummary.total ? `Serviços (${svcSummary.aprovados}/${svcSummary.total}) & Prazo` : 'Adicionar Serviços / Prazo', iconName: 'wrench', onClick: `openServicesModal('${kind}', '${unit.id}')` },
          { label: 'Solicitar Peça / Compra', iconName: 'bag', onClick: `openModal('solicitar_compra', '${kind}:${unit.id}')` },
          { label: 'Editar Tipo de Manutenção', iconName: 'edit', onClick: `openModal('editar_manutencao', '${kind}:${unit.id}')` },
          { label: 'Atualizar Vencimento Doc', iconName: 'file', onClick: `openModal('atualizar_doc', '${kind}:${unit.id}')` },
          { label: 'Histórico do Veículo', iconName: 'history', onClick: `openMaintenanceHistoryModal('${kind}', '${unit.id}')` },
          { label: 'Imprimir OS (PDF)', iconName: 'printer', onClick: `printOrderSheet('os', '${kind}:${unit.id}')` },
          { divider: true },
          { label: 'Concluir / Liberar Veículo', iconName: 'edit', onClick: `openModal('concluir_manutencao', '${kind}:${unit.id}')` }
        ]);

        return `
          <article class="resource-card">
            <div>
              <div class="resource-header">
                <div class="resource-title-group">
                  <div class="resource-name">${escapeHtml(placa)} <span class="badge ${categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(categoria)}">${escapeHtml(categoria)}</span></div>
                </div>
                <div class="card-header-right">
                  ${comprasIconHtml}
                  ${infoIconHtml}
                  <span class="badge badge-amber">Em Manutenção</span>
                  ${menuHtml}
                </div>
              </div>
              <div class="resource-meta">${escapeHtml(modelo || 'Veículo da frota')}</div>

              <div class="meta-pills-row">
                <span class="meta-pill warn">${icon('wrench', 12)} Oficina ${formatElapsed(active.entradaEm)}</span>
                <span class="meta-pill ${deadlineInfo.pillClass}">${icon('calendar', 12)} ${escapeHtml(deadlineInfo.text)}</span>
                <button type="button" class="badge badge-tipo-btn" onclick="openModal('editar_manutencao', '${kind}:${unit.id}')" title="Clique para editar o tipo de manutenção">
                  ${icon('edit', 10)} ${escapeHtml(tipoLabel)}
                </button>
              </div>
            </div>

            ${servicesCardHtml}
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderManutencaoSubpainel(mode) {
  const isCarretas = mode === 'carretas';
  const list = getAllMaintenanceEntries().filter(e => {
    const matchesGroup = isCarretas ? e.categoria === 'Carreta' : ['Cavalo', ...MOTORIZED_CARGO_CATEGORIES].includes(e.categoria);
    if (!matchesGroup) return false;
    const semInfo = getDaysWithoutMaintenanceInfo(e.unit);
    if (subpanelFilter === 'solicitada' && (e.inMaintenance || !e.solicitacao)) return false;
    if (subpanelFilter === 'sem_30' && (semInfo.days === null || semInfo.days < 30)) return false;
    if (subpanelFilter === 'na_oficina' && !e.inMaintenance) return false;
    if (!searchTerm) return true;
    const st = getUnitReadOnlyStatusInfo(e.unit, e.kind);
    const hay = [
      e.categoria, e.placa, e.modelo, st.label,
      e.solicitacao?.motivo, e.solicitacao?.tipoManutencao, e.manutencaoAtiva?.tipoManutencao, e.unit.obs
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) {
    return '<div class="empty-state">Nenhum veículo encontrado para este filtro de manutenção.</div>';
  }

  return `
    <div class="subpanel-grid">
      ${list.map(entry => {
        const { kind, unit, categoria, placa, modelo, inMaintenance, solicitacao } = entry;
        const statusInfo = getUnitReadOnlyStatusInfo(unit, kind);
        const docInfo = getDocExpirationInfo(unit.docVencimento);
        const semInfo = getDaysWithoutMaintenanceInfo(unit);

        let linkedSummary = '';
        if (inMaintenance) {
          const tipoMnt = (unit.manutencaoAtiva?.tipoManutencao || '').trim();
          linkedSummary = `Na oficina há ${formatElapsed(unit.manutencaoAtiva?.entradaEm || unit.manutencaoDesde)}${tipoMnt ? ` • ${tipoMnt}` : ''}`;
        } else if (kind === 'cavalo') {
          const linkedV = getActiveVehicleForCavalo(unit.id);
          linkedSummary = linkedV ? `Puxando ${formatVehicleSummary(linkedV)} (${getStatusLabel(linkedV.status)})` : 'Cavalo livre no pátio';
        } else if (unit.status === 'vazia') {
          linkedSummary = `Pátio / Local: ${unit.localAtual || 'Não informado'}`;
        } else {
          linkedSummary = `${unit.carga?.identificacao || 'Carga ativa'}${unit.carga?.destino ? ` → ${unit.carga.destino}` : ''}`;
        }

        const headerActionIconHtml = inMaintenance
          ? renderMaintInfoTrigger(unit, kind, unit.manutencaoAtiva, docInfo)
          : (solicitacao
            ? renderMaintNotifTrigger([{ kind, unit, sourceLabel: `${categoria} ${placa}`, req: solicitacao }], kind, unit.id, true)
            : '');

        const comprasIconHtml = renderUnitComprasAlertTrigger(kind, unit.id);
        const hasServicesToShow = inMaintenance || (solicitacao && normalizeMaintenanceServices(solicitacao.servicos).length > 0);
        const exposedSvcHtml = hasServicesToShow
          ? renderExposedCardServices(kind, unit.id, inMaintenance ? unit.manutencaoAtiva : solicitacao, !inMaintenance)
          : '';

        const menuHtml = renderCardMenu([
          !inMaintenance
            ? { label: solicitacao ? 'Editar Solicitação' : '+ Solicitar Manutenção', iconName: 'wrench', onClick: `openModal('solicitar_manutencao', '${kind}:${unit.id}')` }
            : { label: 'Serviços / Aprovações & Prazo', iconName: 'wrench', onClick: `openServicesModal('${kind}', '${unit.id}')` },
          { label: 'Solicitar Peça / Compra', iconName: 'bag', onClick: `openModal('solicitar_compra', '${kind}:${unit.id}')` },
          inMaintenance
            ? { label: 'Editar Tipo de Manutenção', iconName: 'edit', onClick: `openModal('editar_manutencao', '${kind}:${unit.id}')` }
            : null,
          inMaintenance
            ? { label: 'Concluir / Liberar Veículo', iconName: 'edit', onClick: `openModal('concluir_manutencao', '${kind}:${unit.id}')` }
            : null,
          { label: 'Atualizar Vencimento Doc', iconName: 'file', onClick: `openModal('atualizar_doc', '${kind}:${unit.id}')` },
          { label: 'Histórico do Veículo', iconName: 'history', onClick: `openMaintenanceHistoryModal('${kind}', '${unit.id}')` },
          (inMaintenance || solicitacao) ? { label: 'Imprimir OS (PDF)', iconName: 'printer', onClick: `printOrderSheet('os', '${kind}:${unit.id}')` } : null,
          (!inMaintenance && solicitacao) ? { divider: true } : null,
          (!inMaintenance && solicitacao) ? { label: 'Cancelar Solicitação', iconName: 'trash', danger: true, onClick: `cancelarSolicitacaoManutencao('${kind}', '${unit.id}')` } : null
        ]);

        const isSolicited = !inMaintenance && Boolean(solicitacao);

        return `
          <article class="resource-card ${isSolicited ? 'has-solicit-alert' : ''}">
            <div>
              <div class="resource-header">
                <div class="resource-title-group">
                  <div class="resource-name">${escapeHtml(placa)} <span class="badge ${categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(categoria)}">${escapeHtml(categoria)}</span></div>
                </div>
                <div class="card-header-right">
                  ${comprasIconHtml}
                  ${headerActionIconHtml}
                  <span class="badge ${statusInfo.badgeClass}">${statusInfo.label}</span>
                  ${menuHtml}
                </div>
              </div>
              <div class="resource-meta">${escapeHtml(modelo || 'Frota')} • Leitura</div>

              <div class="meta-pills-row">
                <span class="meta-pill ${docInfo.pillClass}">${icon('file', 12)} ${escapeHtml(docInfo.text)}</span>
                <span class="meta-pill ${semInfo.pillClass}">${icon('calendar', 12)} ${escapeHtml(semInfo.text)}</span>
                ${inMaintenance ? `<span class="meta-pill warn">${icon('wrench', 12)} Oficina ${formatElapsed(unit.manutencaoAtiva?.entradaEm || unit.manutencaoDesde)}</span>` : ''}
              </div>
            </div>

            ${exposedSvcHtml}
            <div class="info-row-muted">${escapeHtml(linkedSummary)}</div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderManutencaoHistorico() {
  const rows = getAllMaintenanceRecords().filter(r => {
    if (subpanelFilter !== 'todos' && r.estado !== subpanelFilter) return false;
    if (!searchTerm) return true;
    const hay = [r.veiculoLabel, r.placa, r.categoria, r.tipoManutencao, r.motivo, r.obsConclusao, r.solicitante].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!rows.length) {
    return '<div class="empty-state">Nenhum registro de manutenção ou solicitação encontrado.</div>';
  }

  return `
    <div class="admin-shell">
      <div class="data-table-card">
        <div class="data-table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Veículo</th>
                <th>Situação</th>
                <th>Solicitação</th>
                <th>Entrada Oficina</th>
                <th>Demora p/ Entrar</th>
                <th>Tempo na Oficina</th>
                <th>Prazo / SLA</th>
                <th>Tipo / Motivo / Serviços</th>
                <th style="text-align:right">Detalhes</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => {
                let statusBadge = '<span class="badge badge-green">Concluída</span>';
                if (r.estado === 'oficina') statusBadge = '<span class="badge badge-amber">Na Oficina</span>';
                else if (r.estado === 'aguardando') statusBadge = '<span class="badge badge-blue">Aguard. Programação</span>';

                const solTxt = r.solicitadaEm ? formatDateShortBR(r.solicitadaEm) : 'Entrada direta';
                const entTxt = r.entradaEm ? formatDateTimeBR(r.entradaEm) : '—';
                const waitTxt = r.solicitadaEm
                  ? (r.estado === 'aguardando' ? `Aguarda há ${formatDaysCompact(r.esperaMs)}` : formatDurationExact(r.esperaMs))
                  : '—';
                const durTxt = r.entradaEm ? formatDurationExact(r.duracaoMs) : '—';

                let prazoHtml = '<span style="color:#94a3b8">—</span>';
                if (r.prazoConclusao) {
                  const dl = r.estado === 'concluida'
                    ? getDeadlineStatusInfo(r.prazoConclusao, r.saidaEm)
                    : getDeadlineStatusInfo(r.prazoConclusao);
                  prazoHtml = `<span class="badge ${dl.badgeClass}">${escapeHtml(dl.shortText)}</span>`;
                }
                const svcSum = getServicesSummary(r.servicos);
                const tipoTag = r.tipoManutencao ? `<span class="badge badge-gray" style="margin-right:4px;">${escapeHtml(r.tipoManutencao)}</span>` : '';

                return `
                  <tr>
                    <td><strong>${escapeHtml(r.veiculoLabel)}</strong></td>
                    <td>${statusBadge}</td>
                    <td>${escapeHtml(solTxt)}</td>
                    <td style="color:var(--text-muted)">${escapeHtml(entTxt)}</td>
                    <td><strong>${escapeHtml(waitTxt)}</strong></td>
                    <td><strong>${escapeHtml(durTxt)}</strong></td>
                    <td>${prazoHtml}</td>
                    <td style="max-width:250px;">${tipoTag}${escapeHtml(r.motivo)}${svcSum.total ? `<div class="admin-user-sub">Serviços: ${svcSum.aprovados}/${svcSum.total} aprovados</div>` : ''}${r.obsConclusao ? `<div class="admin-user-sub">${escapeHtml(r.obsConclusao)}</div>` : ''}</td>
                    <td style="text-align:right">
                      <button type="button" class="btn btn-sm btn-outline" onclick="openMaintenanceHistoryModal('${r.kind}', '${r.unitId}')">Ver</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// =========================================================
// MÓDULO GERENCIAMENTO DE RISCO (GR)
// =========================================================

function recordGrHistorico(entry) {
  if (!Array.isArray(state.grHistorico)) state.grHistorico = [];
  state.grHistorico.unshift({
    id: genId('grh'),
    data: formatNow(),
    usuario: getCurrentUser() || 'gr',
    ...entry
  });
}

function getGrDateAlertInfo(yyyyMmDd, fallbackText = 'Não cadastrado') {
  if (!yyyyMmDd) {
    return { text: fallbackText, shortText: 'Sem data', pillClass: 'warn', expired: false, expiringSoon: false, missing: true };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const parts = String(yyyyMmDd).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { text: fallbackText, shortText: '—', pillClass: 'warn', expired: false, expiringSoon: false, missing: true };
  }
  const exp = new Date(parts[0], parts[1] - 1, parts[2]);
  const diffDays = Math.round((exp.getTime() - today.getTime()) / 86400000);
  const br = formatDateBR(yyyyMmDd);
  const shortBr = br.slice(0, 5);

  if (diffDays < 0) {
    return { text: `Vencido em ${br} (${Math.abs(diffDays)}d atraso)`, shortText: `Venc. ${shortBr}`, pillClass: 'danger', expired: true, expiringSoon: false, missing: false };
  }
  if (diffDays <= 15) {
    return { text: `Vence ${br} (em ${diffDays}d)`, shortText: `${shortBr} (${diffDays}d)`, pillClass: 'warn', expired: false, expiringSoon: true, missing: false };
  }
  return { text: `Válido até ${br}`, shortText: `Até ${shortBr}`, pillClass: 'ok', expired: false, expiringSoon: false, missing: false };
}

function getDriverGrReadiness(m) {
  const gr = normalizeDriverGr(m?.gr, m);
  const reasons = [];
  let level = 'apto';

  const pesq = getGrDateAlertInfo(gr.pesquisaValidade, 'Sem pesquisa GR');
  const cnh = getGrDateAlertInfo(gr.cnhValidade, 'Sem validade CNH');
  const tox = getGrDateAlertInfo(gr.toxicologicoValidade, 'Sem toxicológico');

  if (gr.status === 'bloqueado') {
    level = 'bloqueado';
    reasons.push('Ficha marcada como Bloqueada no GR');
  }
  if (pesq.expired) {
    level = 'bloqueado';
    reasons.push(`Pesquisa ${gr.gerenciadora || 'GR'}: ${pesq.text}`);
  } else if (pesq.expiringSoon || pesq.missing) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push(pesq.missing ? 'Pesquisa GR sem validade lançada' : `Pesquisa ${gr.gerenciadora || 'GR'}: ${pesq.text}`);
  }

  if (cnh.expired) {
    level = 'bloqueado';
    reasons.push(`CNH: ${cnh.text}`);
  } else if (cnh.expiringSoon) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push(`CNH: ${cnh.text}`);
  }

  if (tox.expired) {
    level = 'bloqueado';
    reasons.push(`Toxicológico: ${tox.text}`);
  } else if (tox.expiringSoon) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push(`Toxicológico: ${tox.text}`);
  }

  if (gr.status === 'pendente' && level === 'apto') {
    level = 'pendente';
    reasons.push('Marcado como Pendência no GR');
  }

  const badgeClass = level === 'bloqueado' ? 'badge-red' : (level === 'pendente' ? 'badge-amber' : 'badge-green');
  const label = level === 'bloqueado' ? 'Bloqueado GR' : (level === 'pendente' ? 'Pendência GR' : 'Apto GR');
  return { level, badgeClass, label, reasons, gr, pesq, cnh, tox };
}

function getVehicleGrReadiness(unit, kind) {
  const gr = normalizeVehicleGr(unit?.gr, unit, kind);
  const reasons = [];
  let level = 'apto';

  const list = gr.checklistItens || [];
  const okCount = list.filter(i => i.ok).length;
  const pendentes = list.length - okCount;
  const chkDate = getGrDateAlertInfo(gr.checklistValidade, 'Sem checklist programado');
  const anttDate = getGrDateAlertInfo(gr.anttValidade, 'Sem ANTT lançada');

  if (gr.status === 'bloqueado') {
    level = 'bloqueado';
    reasons.push('Veículo bloqueado na ficha GR');
  }

  if (gr.sinalStatus === 'sem_sinal') {
    level = 'bloqueado';
    reasons.push('Rastreador sem sinal');
  } else if (gr.sinalStatus === 'alerta') {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push('Sinal de rastreador em alerta');
  }

  if (!list.length) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push('Nenhum checklist GR aplicado');
  } else if (pendentes > 0) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push(`${pendentes} item(ns) pendente(s) no checklist`);
  }

  if (chkDate.expired) {
    level = 'bloqueado';
    reasons.push(`Checklist GR ${chkDate.text}`);
  } else if (chkDate.expiringSoon || (list.length > 0 && chkDate.missing)) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push(chkDate.missing ? 'Checklist GR sem validade definida' : `Checklist GR: ${chkDate.text}`);
  }

  if (anttDate.expired) {
    if (level !== 'bloqueado') level = 'pendente';
    reasons.push(`ANTT ${anttDate.text}`);
  }

  if (gr.status === 'pendente' && level === 'apto') {
    level = 'pendente';
    reasons.push('Marcado como Pendência no GR');
  }

  const badgeClass = level === 'bloqueado' ? 'badge-red' : (level === 'pendente' ? 'badge-amber' : 'badge-green');
  const label = level === 'bloqueado' ? 'Bloqueado GR' : (level === 'pendente' ? 'Pendência GR' : 'Apto GR');

  let chkStatus = 'em_dia';
  if (!list.length) chkStatus = 'sem';
  else if (pendentes > 0 || chkDate.expired || chkDate.expiringSoon || chkDate.missing || gr.status !== 'apto') chkStatus = 'pendente';

  return {
    level,
    badgeClass,
    label,
    reasons,
    gr,
    chkDate,
    anttDate,
    chkStatus,
    chkSummary: { total: list.length, okCount, pendentes, list }
  };
}

function getAllGrUnits() {
  const cavs = (state.cavalos || []).map(c => ({
    kind: 'cavalo',
    unit: c,
    categoria: 'Cavalo',
    placa: c.placa,
    modelo: c.modelo || '',
    inMaintenance: getUnitInMaintenance(c, 'cavalo'),
    readiness: getVehicleGrReadiness(c, 'cavalo')
  }));
  const carga = (state.veiculosCarga || []).map(v => ({
    kind: 'veiculo',
    unit: v,
    categoria: v.categoria,
    placa: v.placa,
    modelo: v.subtipo || '',
    inMaintenance: getUnitInMaintenance(v, 'veiculo'),
    readiness: getVehicleGrReadiness(v, 'veiculo')
  }));
  return [...cavs, ...carga];
}

function getGrDashboardStats() {
  const drivers = (state.motoristas || []).map(m => ({ m, r: getDriverGrReadiness(m) }));
  const units = getAllGrUnits();

  const driversAptos = drivers.filter(d => d.r.level === 'apto').length;
  const driversPend = drivers.filter(d => d.r.level === 'pendente').length;
  const driversBloq = drivers.filter(d => d.r.level === 'bloqueado').length;

  const vehAptos = units.filter(u => u.readiness.level === 'apto').length;
  const vehPend = units.filter(u => u.readiness.level === 'pendente').length;
  const vehBloq = units.filter(u => u.readiness.level === 'bloqueado').length;

  const chkEmDia = units.filter(u => u.readiness.chkStatus === 'em_dia').length;
  const chkPendentes = units.filter(u => u.readiness.chkStatus === 'pendente').length;
  const chkSem = units.filter(u => u.readiness.chkStatus === 'sem').length;

  const sinalOk = units.filter(u => u.readiness.gr.sinalStatus === 'ok').length;
  const sinalAlerta = units.filter(u => u.readiness.gr.sinalStatus !== 'ok').length;

  const painelVeh = units.filter(u => u.readiness.level !== 'apto' || u.readiness.chkStatus !== 'em_dia').length;
  const painelDrv = drivers.filter(d => d.r.level !== 'apto').length;
  const painelTotal = painelVeh + painelDrv;

  return {
    totalDrivers: drivers.length,
    totalUnits: units.length,
    driversAptos,
    driversPend,
    driversBloq,
    vehAptos,
    vehPend,
    vehBloq,
    chkEmDia,
    chkPendentes,
    chkSem,
    sinalOk,
    sinalAlerta,
    painelVeh,
    painelDrv,
    painelTotal,
    totalAptos: driversAptos + vehAptos,
    totalPend: driversPend + vehPend,
    totalBloq: driversBloq + vehBloq
  };
}

function getCardGrAlerts(v) {
  const alerts = [];
  const vr = getVehicleGrReadiness(v, 'veiculo');
  if (vr.level !== 'apto') {
    alerts.push({ sourceLabel: `${v.categoria} ${v.placa}`, level: vr.level, label: vr.label, reasons: vr.reasons });
  }
  const cav = v?.cavaloId ? getCavaloById(v.cavaloId) : null;
  if (cav) {
    const cr = getVehicleGrReadiness(cav, 'cavalo');
    if (cr.level !== 'apto') {
      alerts.push({ sourceLabel: `Cavalo ${cav.placa}`, level: cr.level, label: cr.label, reasons: cr.reasons });
    }
  }
  const mot = v?.motoristaId ? getMotoristaById(v.motoristaId) : null;
  if (mot) {
    const mr = getDriverGrReadiness(mot);
    if (mr.level !== 'apto') {
      alerts.push({ sourceLabel: `Mot. ${mot.nome}`, level: mr.level, label: mr.label, reasons: mr.reasons });
    }
  }
  const b2 = getBitremB2(v);
  if (b2) {
    const b2r = getVehicleGrReadiness(b2, 'veiculo');
    if (b2r.level !== 'apto') {
      alerts.push({ sourceLabel: `Bitrem B2 ${b2.placa}`, level: b2r.level, label: b2r.label, reasons: b2r.reasons });
    }
  }
  return alerts;
}

function renderGrAlertTrigger(alerts) {
  if (!alerts || !alerts.length) return '';
  const hasCritical = alerts.some(a => a.level === 'bloqueado');
  const titleHint = alerts.map(a => `${a.sourceLabel} (${a.label}): ${a.reasons.join('; ')}`).join(' | ');

  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="gr-alert-icon-btn ${hasCritical ? 'critical' : ''}" title="${escapeHtml(titleHint)}" aria-label="Alerta de Gerenciamento de Risco">
        ${icon('shield', 12)}
        <span class="maint-notif-dot" style="${hasCritical ? '' : 'background:#7c3aed;'}"></span>
      </button>
      <div class="maint-notif-popover is-gr" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>Alerta Gerenciamento de Risco</span>
          <span class="badge ${hasCritical ? 'badge-red' : 'badge-amber'}">${hasCritical ? 'Bloqueado' : 'Pendência'}</span>
        </div>
        ${alerts.map(a => `
          <div class="maint-notif-entry">
            <div class="maint-notif-entry-top">
              <span>${escapeHtml(a.sourceLabel)}</span>
              <span class="badge ${a.level === 'bloqueado' ? 'badge-red' : 'badge-amber'}">${escapeHtml(a.label)}</span>
            </div>
            <div style="font-size:11.5px; color:var(--text-muted);">${escapeHtml(a.reasons.join(' • '))}</div>
          </div>
        `).join('')}
        <div class="maint-popover-footer">
          <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); enterModule('gr')">
            ${icon('shield', 12)} Abrir Painel GR
          </button>
        </div>
      </div>
    </div>
  `;
}

function getGrSignalBadgeInfo(sinalStatus) {
  if (sinalStatus === 'sem_sinal') return { label: 'Sem Sinal', badgeClass: 'badge-red', cellClass: 'danger' };
  if (sinalStatus === 'alerta') return { label: 'Sinal Alerta', badgeClass: 'badge-amber', cellClass: 'warn' };
  return { label: 'Sinal OK', badgeClass: 'badge-green', cellClass: 'ok' };
}

function toggleGrChecklistItem(kind, id, itemId) {
  const unit = getFleetUnit(kind, id);
  if (!unit) return;
  unit.gr = normalizeVehicleGr(unit.gr, unit, kind);
  const item = (unit.gr.checklistItens || []).find(i => i.id === itemId);
  if (!item) return;

  item.ok = !item.ok;
  item.checkedEm = item.ok ? new Date().toISOString() : null;
  item.checkedPor = item.ok ? (getCurrentUser() || 'gr') : '';
  unit.gr.ultimoChecklistEm = new Date().toISOString();
  unit.gr.ultimoChecklistPor = getCurrentUser() || 'gr';

  saveState();
  renderAll();
  if (activeModal && activeModal.type === 'gr_checklist' && activeModal.targetId === `${kind}:${id}`) {
    renderGrChecklistModalContent(`${kind}:${id}`);
  }
  showToast(item.ok ? `Item conferido: ${item.item}` : `Item marcado como pendente.`);
}

function aprovarChecklistGr(kind, id, closeOnSuccess = false) {
  if (!requireSectorAccess('gr', 'aprovar checklist no Gerenciamento de Risco')) return;
  const unit = getFleetUnit(kind, id);
  if (!unit) return;
  unit.gr = normalizeVehicleGr(unit.gr, unit, kind);

  const isModalOpenForUnit = Boolean(
    activeModal && activeModal.type === 'gr_checklist' && activeModal.targetId === `${kind}:${id}`
  );
  if (isModalOpenForUnit) {
    const modalValEl = document.getElementById('f-grc-validade');
    const modalSigEl = document.getElementById('f-grc-sinal');
    if (modalValEl) unit.gr.checklistValidade = modalValEl.value || '';
    if (modalSigEl && modalSigEl.value) unit.gr.sinalStatus = modalSigEl.value;
  }

  const list = unit.gr.checklistItens || [];
  const pendentes = list.filter(i => !i.ok).length;
  const label = getUnitLabel(unit, kind);

  if (!list.length) {
    showToast(`Aplique e confira os itens do checklist de ${label} antes de aprovar.`);
    if (!isModalOpenForUnit) openModal('gr_checklist', `${kind}:${id}`);
    return;
  }

  if (pendentes > 0) {
    showToast(`Conclua os ${pendentes} item(ns) pendente(s) do checklist de ${label} antes de aprovar.`);
    if (!isModalOpenForUnit) openModal('gr_checklist', `${kind}:${id}`);
    return;
  }

  if (unit.gr.sinalStatus !== 'ok') {
    const sig = getGrSignalBadgeInfo(unit.gr.sinalStatus);
    const okConfirm = confirm(`O rastreador de ${label} está como "${sig.label}". Confirmar sinal normalizado (Sinal OK) e liberar veículo no GR?`);
    if (!okConfirm) {
      if (!isModalOpenForUnit) openModal('gr_checklist', `${kind}:${id}`);
      return;
    }
    unit.gr.sinalStatus = 'ok';
  }

  const curChkDate = getGrDateAlertInfo(unit.gr.checklistValidade);
  if (!unit.gr.checklistValidade || curChkDate.missing || curChkDate.expired || curChkDate.expiringSoon) {
    unit.gr.checklistValidade = ymdFromNow(30);
  }

  unit.gr.status = 'apto';
  unit.gr.ultimoChecklistEm = new Date().toISOString();
  unit.gr.ultimoChecklistPor = getCurrentUser() || 'gr';

  const readiness = getVehicleGrReadiness(unit, kind);
  recordGrHistorico({
    tipo: 'checklist',
    acao: 'Checklist Aprovado / Veículo Liberado GR',
    alvo: label,
    status: readiness.level,
    resumo: `${readiness.chkSummary.okCount}/${readiness.chkSummary.total} itens OK • Sinal OK • Vál. ${formatDateBR(unit.gr.checklistValidade)}${readiness.level !== 'apto' && readiness.reasons.length ? ` • Obs: ${readiness.reasons[0]}` : ''}`
  });

  saveState();
  if (closeOnSuccess && isModalOpenForUnit) {
    closeModal();
  }
  renderAll();
  if (!closeOnSuccess && isModalOpenForUnit) {
    renderGrChecklistModalContent(`${kind}:${id}`);
  }

  if (readiness.level === 'apto') {
    showToast(`Checklist de ${label} aprovado! Veículo liberado (válido até ${formatDateBR(unit.gr.checklistValidade)}).`);
  } else {
    showToast(`Checklist aprovado até ${formatDateBR(unit.gr.checklistValidade)}. Pendência restante: ${readiness.reasons.join('; ')}.`);
  }
}

function aprovarMotoristaGr(id) {
  if (!requireSectorAccess('gr', 'aprovar motorista no Gerenciamento de Risco')) return;
  const m = getMotoristaById(id);
  if (!m) return;
  m.gr = normalizeDriverGr(m.gr, m);
  const testReady = getDriverGrReadiness({ ...m, gr: { ...m.gr, status: 'apto' } });
  if (testReady.level !== 'apto') {
    showToast(`Atualize os documentos antes de aprovar: ${testReady.reasons.join('; ')}.`);
    openModal('gr_editar_motorista', m.id);
    return;
  }

  m.gr.status = 'apto';
  recordGrHistorico({
    tipo: 'ficha_motorista',
    acao: 'Motorista Aprovado / Liberado GR',
    alvo: m.nome,
    status: 'apto',
    resumo: `${m.gr.gerenciadora || 'GR'}${m.gr.pesquisaValidade ? ` • Pesq. até ${formatDateBR(m.gr.pesquisaValidade)}` : ''}`
  });

  saveState();
  renderAll();
  showToast(`Motorista ${m.nome} aprovado e liberado no GR!`);
}

function applyDriverGrFormFromModal(m, forceStatus = null) {
  const gr = normalizeDriverGr(m.gr, m);
  gr.status = forceStatus || (document.getElementById('f-grm-status')?.value || 'apto');
  gr.gerenciadora = (document.getElementById('f-grm-ger')?.value || '').trim() || 'Buonny';
  gr.cpf = (document.getElementById('f-grm-cpf')?.value || '').trim();
  gr.rg = (document.getElementById('f-grm-rg')?.value || '').trim();
  gr.protocolo = (document.getElementById('f-grm-prot')?.value || '').trim();
  gr.pesquisaValidade = document.getElementById('f-grm-pesq-val')?.value || '';
  gr.cnhValidade = document.getElementById('f-grm-cnh-val')?.value || '';
  gr.toxicologicoValidade = document.getElementById('f-grm-tox-val')?.value || '';
  gr.mopp = Boolean(document.getElementById('f-grm-mopp')?.checked);
  gr.cursoBlindado = Boolean(document.getElementById('f-grm-blind')?.checked);
  gr.obs = (document.getElementById('f-grm-obs')?.value || '').trim();
  m.gr = gr;
  return gr;
}

function salvarEAprovarFichaDriverGr(id) {
  if (!requireSectorAccess('gr', 'aprovar ficha de motorista no GR')) return;
  const m = getMotoristaById(id);
  if (!m) return;
  applyDriverGrFormFromModal(m, 'apto');
  const r = getDriverGrReadiness(m);
  if (r.level !== 'apto') {
    m.gr.status = r.level === 'bloqueado' ? 'bloqueado' : 'pendente';
    const sel = document.getElementById('f-grm-status');
    if (sel) sel.value = m.gr.status;
    saveState();
    renderAll();
    showToast(`Dados salvos, mas falta regularizar para aprovar: ${r.reasons.join('; ')}.`);
    return;
  }

  recordGrHistorico({
    tipo: 'ficha_motorista',
    acao: 'Ficha GR Aprovada / Motorista Liberado',
    alvo: `Motorista ${m.nome}`,
    status: 'apto',
    resumo: `${m.gr.gerenciadora}${m.gr.protocolo ? ` (${m.gr.protocolo})` : ''} • Pesquisa: ${r.pesq.shortText} • Tox: ${r.tox.shortText}`
  });
  saveState();
  closeModal();
  renderAll();
  showToast(`Ficha GR de ${m.nome} aprovada e liberada!`);
}

function applyVehicleGrFormFromModal(unit, kind, forceStatus = null) {
  const gr = normalizeVehicleGr(unit.gr, unit, kind);
  gr.status = forceStatus || (document.getElementById('f-grv-status')?.value || 'apto');
  gr.sinalStatus = document.getElementById('f-grv-sinal')?.value || 'ok';
  gr.rastreadorPrincipal = (document.getElementById('f-grv-rast')?.value || '').trim();
  gr.idRastreador = (document.getElementById('f-grv-id')?.value || '').trim();
  gr.redundanciaIsca = (document.getElementById('f-grv-isca')?.value || '').trim();
  gr.checklistValidade = document.getElementById('f-grv-chk-val')?.value || '';
  gr.antt = (document.getElementById('f-grv-antt')?.value || '').trim();
  gr.anttValidade = document.getElementById('f-grv-antt-val')?.value || '';
  gr.tecnologias = parsePreparadoList(document.getElementById('f-grv-tecnologias')?.value || '');
  gr.obs = (document.getElementById('f-grv-obs')?.value || '').trim();
  unit.gr = gr;
  return gr;
}

function salvarEAprovarFichaVehicleGr(kind, id) {
  if (!requireSectorAccess('gr', 'aprovar ficha de veículo no GR')) return;
  const unit = getFleetUnit(kind, id);
  if (!unit) return;
  applyVehicleGrFormFromModal(unit, kind, 'apto');
  const label = getUnitLabel(unit, kind);
  const r = getVehicleGrReadiness(unit, kind);

  if (unit.gr.sinalStatus !== 'ok' || r.anttDate.expired) {
    unit.gr.status = r.level === 'bloqueado' ? 'bloqueado' : 'pendente';
    const sel = document.getElementById('f-grv-status');
    if (sel) sel.value = unit.gr.status;
    saveState();
    renderAll();
    const blockers = [];
    if (unit.gr.sinalStatus !== 'ok') blockers.push(getGrSignalBadgeInfo(unit.gr.sinalStatus).label);
    if (r.anttDate.expired) blockers.push(`ANTT ${r.anttDate.text}`);
    showToast(`Dados salvos, mas regularize na ficha para liberar: ${blockers.join('; ')}.`);
    return;
  }

  recordGrHistorico({
    tipo: 'ficha_veiculo',
    acao: 'Ficha GR Aprovada / Veículo Atualizado',
    alvo: label,
    status: r.level,
    resumo: `${unit.gr.rastreadorPrincipal || 'Sem rastreador'} (${getGrSignalBadgeInfo(unit.gr.sinalStatus).label}) • ${unit.gr.tecnologias.length} tecnologias`
  });
  saveState();
  closeModal();
  renderAll();
  if (r.level === 'apto' && r.chkStatus === 'em_dia') {
    showToast(`Ficha GR de ${label} aprovada e liberada!`);
  } else {
    showToast(`Ficha GR de ${label} aprovada! Pendência restante: ${r.reasons.join('; ')}.`);
  }
}

function applyDefaultGrChecklist(kind, id) {
  const unit = getFleetUnit(kind, id);
  if (!unit) return;
  unit.gr = normalizeVehicleGr(unit.gr, unit, kind);
  const defaults = getDefaultGrChecklistForUnit(unit, kind);

  const existingTexts = new Set((unit.gr.checklistItens || []).map(i => i.item.toLowerCase()));
  defaults.forEach(desc => {
    if (!existingTexts.has(desc.toLowerCase())) {
      unit.gr.checklistItens.push({
        id: genId('grc'),
        item: desc,
        ok: false,
        checkedEm: null,
        checkedPor: ''
      });
    }
  });
  saveState();
  renderAll();
  if (activeModal && activeModal.type === 'gr_checklist' && activeModal.targetId === `${kind}:${id}`) {
    renderGrChecklistModalContent(`${kind}:${id}`);
  }
  showToast(`Checklist padrão carregado em ${getUnitLabel(unit, kind)}!`);
}

function addGrChecklistItem(kind, id) {
  const unit = getFleetUnit(kind, id);
  if (!unit) return;
  const input = document.getElementById('f-grc-new-item');
  const desc = (input?.value || '').trim();
  if (!desc) {
    alert('Descreva o item do checklist de risco.');
    input?.focus();
    return;
  }
  unit.gr = normalizeVehicleGr(unit.gr, unit, kind);
  unit.gr.checklistItens.push({
    id: genId('grc'),
    item: desc,
    ok: false,
    checkedEm: null,
    checkedPor: ''
  });
  saveState();
  renderAll();
  renderGrChecklistModalContent(`${kind}:${id}`);
  showToast('Item adicionado ao checklist GR!');
}

function removeGrChecklistItem(kind, id, itemId) {
  const unit = getFleetUnit(kind, id);
  if (!unit || !unit.gr) return;
  unit.gr.checklistItens = (unit.gr.checklistItens || []).filter(i => i.id !== itemId);
  saveState();
  renderAll();
  renderGrChecklistModalContent(`${kind}:${id}`);
  showToast('Item removido do checklist.');
}

function saveGrChecklistMeta(kind, id) {
  const unit = getFleetUnit(kind, id);
  if (!unit) return;
  unit.gr = normalizeVehicleGr(unit.gr, unit, kind);
  const valEl = document.getElementById('f-grc-validade');
  const sigEl = document.getElementById('f-grc-sinal');
  const stEl = document.getElementById('f-grc-status');
  if (valEl) unit.gr.checklistValidade = valEl.value || '';
  if (sigEl) unit.gr.sinalStatus = sigEl.value || 'ok';
  if (stEl) unit.gr.status = stEl.value || 'apto';
  unit.gr.ultimoChecklistEm = new Date().toISOString();
  unit.gr.ultimoChecklistPor = getCurrentUser() || 'gr';

  const readiness = getVehicleGrReadiness(unit, kind);
  recordGrHistorico({
    tipo: 'checklist',
    acao: 'Checklist Atualizado',
    alvo: getUnitLabel(unit, kind),
    status: readiness.level,
    resumo: `${readiness.chkSummary.okCount}/${readiness.chkSummary.total} itens OK • Sinal ${getGrSignalBadgeInfo(unit.gr.sinalStatus).label}${unit.gr.checklistValidade ? ` • Vál. ${formatDateBR(unit.gr.checklistValidade)}` : ''}`
  });

  saveState();
  renderAll();
  renderGrChecklistModalContent(`${kind}:${id}`);
  showToast(`Checklist de ${getUnitLabel(unit, kind)} salvo!`);
}

function renderGrChecklistModalContent(ref) {
  const { kind, id } = parseUnitRef(ref);
  const unit = getFleetUnit(kind, id);
  if (!unit) { closeModal(); return; }

  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const footerEl = document.getElementById('modal-footer');
  const modalCard = document.querySelector('#modal-backdrop .modal-card');
  if (modalCard) modalCard.classList.add('modal-wide');

  const r = getVehicleGrReadiness(unit, kind);
  const pct = r.chkSummary.total ? Math.round((r.chkSummary.okCount / r.chkSummary.total) * 100) : 0;

  titleEl.textContent = `Checklist de Risco — ${getUnitLabel(unit, kind)}`;
  bodyEl.innerHTML = `
    <div class="admin-subbox" style="display:flex; flex-direction:column; gap:10px;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <div>
          <div style="font-weight:700; color:var(--text-main);">${escapeHtml(unit.gr.rastreadorPrincipal || 'Sem rastreador principal')}${unit.gr.idRastreador ? ` • ID ${escapeHtml(unit.gr.idRastreador)}` : ''}</div>
          <div style="font-size:12px; color:#64748b;">${unit.gr.ultimoChecklistEm ? `Última conferência: ${formatDateTimeBR(unit.gr.ultimoChecklistEm)} (@${escapeHtml(unit.gr.ultimoChecklistPor || 'gr')})` : 'Nenhuma inspeção registrada'}</div>
        </div>
        <span class="badge ${r.badgeClass}">${escapeHtml(r.label)}</span>
      </div>

      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grc-validade">Validade do Checklist</label>
          <input class="form-input" type="date" id="f-grc-validade" value="${escapeHtml(unit.gr.checklistValidade || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grc-sinal">Sinal de Rastreamento</label>
          <select class="form-select" id="f-grc-sinal">
            <option value="ok" ${unit.gr.sinalStatus === 'ok' ? 'selected' : ''}>Sinal OK (Ativo)</option>
            <option value="alerta" ${unit.gr.sinalStatus === 'alerta' ? 'selected' : ''}>Sinal em Alerta / Oscilando</option>
            <option value="sem_sinal" ${unit.gr.sinalStatus === 'sem_sinal' ? 'selected' : ''}>Sem Sinal (Bloqueio Preventivo)</option>
          </select>
        </div>
      </div>

      <div style="display:flex; align-items:flex-end; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <div class="form-field" style="flex:1; min-width:190px;">
          <label class="form-label" for="f-grc-status">Parecer GR do Veículo</label>
          <select class="form-select" id="f-grc-status">
            <option value="apto" ${unit.gr.status === 'apto' ? 'selected' : ''}>Apto / Liberado GR</option>
            <option value="pendente" ${unit.gr.status === 'pendente' ? 'selected' : ''}>Pendência GR</option>
            <option value="bloqueado" ${unit.gr.status === 'bloqueado' ? 'selected' : ''}>Bloqueado GR</option>
          </select>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-outline" onclick="applyDefaultGrChecklist('${kind}', '${id}')">+ Itens Padrão</button>
          <button type="button" class="btn btn-sm btn-primary" onclick="saveGrChecklistMeta('${kind}', '${id}')">Salvar Status &amp; Validade</button>
        </div>
      </div>
    </div>

    <div class="svc-progress-wrap">
      <div class="svc-progress-head">
        <span>Itens Conferidos</span>
        <strong>${r.chkSummary.okCount} de ${r.chkSummary.total} OK (${r.chkSummary.total ? pct + '%' : 'nenhum item'})</strong>
      </div>
      <div class="maint-bar-track">
        <div class="maint-bar-fill" style="width:${pct}%; background:${r.chkSummary.total > 0 && r.chkSummary.pendentes === 0 ? '#10b981' : '#7c3aed'};"></div>
      </div>
    </div>

    <div style="display:flex; gap:8px; align-items:center;">
      <input class="form-input" id="f-grc-new-item" placeholder="Novo item de checklist (ex: Conferir trava 5ª roda, lacre...)" onkeydown="if(event.key==='Enter'){event.preventDefault();addGrChecklistItem('${kind}','${id}');}" />
      <button type="button" class="btn btn-sm btn-primary" style="white-space:nowrap;" onclick="addGrChecklistItem('${kind}', '${id}')">+ Adicionar Item</button>
    </div>

    <div class="svc-checklist">
      ${!r.chkSummary.list.length
        ? '<div class="empty-state" style="padding:16px;">Nenhum item no checklist GR ainda. Use "+ Itens Padrão" ou adicione acima.</div>'
        : r.chkSummary.list.map(it => `
          <div class="svc-item ${it.ok ? 'approved' : ''}">
            <div class="svc-item-left">
              <button type="button" class="svc-check-btn" onclick="toggleGrChecklistItem('${kind}', '${id}', '${it.id}')" title="${it.ok ? 'Marcar como pendente' : 'Marcar como OK'}">✓</button>
              <div style="min-width:0;">
                <div class="svc-item-text">${escapeHtml(it.item)}</div>
                <div class="svc-item-meta">${it.ok ? `Conferido${it.checkedEm ? ' em ' + formatDateTimeBR(it.checkedEm) : ''}${it.checkedPor ? ' por @' + escapeHtml(it.checkedPor) : ''}` : 'Pendente de inspeção'}</div>
              </div>
            </div>
            <div class="svc-item-right">
              <button type="button" class="btn btn-sm ${it.ok ? 'btn-green' : 'btn-outline'}" onclick="toggleGrChecklistItem('${kind}', '${id}', '${it.id}')">
                ${it.ok ? 'OK ✓' : 'Aprovar'}
              </button>
              <button type="button" class="btn-remove-sm" onclick="removeGrChecklistItem('${kind}', '${id}', '${it.id}')" title="Remover item">✕</button>
            </div>
          </div>
        `).join('')}
    </div>
  `;

  const canApproveInModal = r.chkSummary.total > 0 && (r.chkStatus !== 'em_dia' || r.gr.status !== 'apto' || r.level !== 'apto');
  footerEl.innerHTML = canApproveInModal
    ? `
      <button type="button" class="btn btn-outline" onclick="closeModal()">Fechar</button>
      <button type="button" class="btn ${r.chkSummary.pendentes === 0 ? 'btn-green' : 'btn-primary'}" onclick="aprovarChecklistGr('${kind}', '${id}', true)">
        ✓ Aprovar e Liberar Veículo
      </button>
    `
    : `<button type="button" class="btn btn-primary" onclick="closeModal()">Fechar</button>`;
}

function renderExposedGrChecklist(kind, unitId, readiness) {
  const sum = readiness.chkSummary;
  const badgeCls = !sum.total ? 'badge-gray' : (sum.pendentes === 0 ? 'badge-green' : 'badge-amber');
  const canApproveChecklist = sum.total > 0 && sum.pendentes === 0 && (readiness.chkStatus !== 'em_dia' || readiness.gr.status !== 'apto');

  return `
    <div class="card-services-panel">
      <div class="card-services-head">
        <span class="card-services-title">
          Checklist GR
          <span class="badge ${badgeCls}">${sum.okCount}/${sum.total} OK</span>
        </span>
        <div class="card-services-actions">
          ${canApproveChecklist ? `<button type="button" class="card-approve-btn" onclick="aprovarChecklistGr('${kind}', '${unitId}')" title="Aprovar checklist, renovar validade (+30d) e liberar veículo no GR">✓ Aprovar</button>` : ''}
          <button type="button" class="linked-link-btn" onclick="openModal('gr_checklist', '${kind}:${unitId}')" title="Gerenciar itens e validade do checklist">
            ${sum.total ? '+ / Editar' : '+ Aplicar'}
          </button>
        </div>
      </div>
      ${sum.list.length ? `
        <div class="card-services-list">
          ${sum.list.map(it => `
            <div class="card-svc-row ${it.ok ? 'approved' : ''}">
              <button type="button" class="card-svc-check" onclick="toggleGrChecklistItem('${kind}', '${unitId}', '${it.id}')" title="${it.ok ? 'Desmarcar' : 'Aprovar item'}">✓</button>
              <span class="card-svc-desc">${escapeHtml(it.item)}</span>
              ${it.ok ? '<span class="card-svc-tags"><span class="card-svc-tag">OK</span></span>' : ''}
            </div>
          `).join('')}
        </div>
      ` : `
        <button type="button" class="card-svc-empty" onclick="applyDefaultGrChecklist('${kind}', '${unitId}')">
          Sem itens lançados • + Carregar Checklist Padrão
        </button>
      `}
    </div>
  `;
}

function renderGrDriverInfoTrigger(m, r) {
  const linked = getActiveVehicleForMotorista(m.id);
  const gr = r.gr;
  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="maint-info-icon-btn" title="Ver detalhes cadastrais GR do motorista" aria-label="Detalhes GR do motorista">
        ${icon('info', 13)}
      </button>
      <div class="maint-notif-popover is-info" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>Ficha GR — Motorista</span>
          <span class="badge ${r.badgeClass}">${escapeHtml(r.label)}</span>
        </div>
        <div class="maint-popover-rows">
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">CPF / RG</span>
            <span class="maint-popover-row-val">${escapeHtml(gr.cpf || 'Não informado')}${gr.rg ? ` • RG ${escapeHtml(gr.rg)}` : ''}</span>
          </div>
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Gerenciadora &amp; Protocolo</span>
            <span class="maint-popover-row-val">${escapeHtml(gr.gerenciadora || 'Não informada')}${gr.protocolo ? ` • Prot. ${escapeHtml(gr.protocolo)}` : ''}</span>
          </div>
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Operação Atual</span>
            <span class="maint-popover-row-val">${linked ? escapeHtml(formatVehicleSummary(linked)) : 'Sem veículo vinculado'}</span>
          </div>
          ${gr.obs ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Observações GR</span>
              <span class="maint-popover-row-val">${escapeHtml(gr.obs)}</span>
            </div>
          ` : ''}
        </div>
        <div class="maint-popover-footer">
          <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); openModal('gr_editar_motorista', '${m.id}')">
            ${icon('edit', 12)} Editar Ficha GR
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderGrVehicleInfoTrigger(unit, kind, r) {
  const gr = r.gr;
  const sig = getGrSignalBadgeInfo(gr.sinalStatus);
  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="maint-info-icon-btn" title="Ver detalhes técnicos GR do veículo" aria-label="Detalhes GR do veículo">
        ${icon('info', 13)}
      </button>
      <div class="maint-notif-popover is-info" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>Ficha GR — ${escapeHtml(unit.placa)}</span>
          <span class="badge ${r.badgeClass}">${escapeHtml(r.label)}</span>
        </div>
        <div class="maint-popover-rows">
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Rastreador Principal</span>
            <span class="maint-popover-row-val">${escapeHtml(gr.rastreadorPrincipal || 'Não informado')}${gr.idRastreador ? ` (ID ${escapeHtml(gr.idRastreador)})` : ''} • <strong>${escapeHtml(sig.label)}</strong></span>
          </div>
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Isca / Redundância</span>
            <span class="maint-popover-row-val">${escapeHtml(gr.redundanciaIsca || 'Nenhuma configurada')}</span>
          </div>
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">ANTT / RNTRC</span>
            <span class="maint-popover-row-val">${escapeHtml(gr.antt || 'Não informado')} (${escapeHtml(r.anttDate.text)})</span>
          </div>
          ${gr.obs ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Observações GR</span>
              <span class="maint-popover-row-val">${escapeHtml(gr.obs)}</span>
            </div>
          ` : ''}
        </div>
        <div class="maint-popover-footer">
          <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); openModal('gr_editar_veiculo', '${kind}:${unit.id}')">
            ${icon('edit', 12)} Editar Ficha GR
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderGrCharts() {
  const s = getGrDashboardStats();
  const totalPessoasEVeic = s.totalDrivers + s.totalUnits;
  const aptosPct = totalPessoasEVeic ? Math.round((s.totalAptos / totalPessoasEVeic) * 100) : 100;
  const chkPct = s.totalUnits ? Math.round((s.chkEmDia / s.totalUnits) * 100) : 100;
  const sinalPct = s.totalUnits ? Math.round((s.sinalOk / s.totalUnits) * 100) : 100;
  const pesqPct = s.totalDrivers ? Math.round((s.driversAptos / s.totalDrivers) * 100) : 100;
  const drvToxOk = (state.motoristas || []).filter(m => !getDriverGrReadiness(m).tox.expired).length;
  const drvToxPct = s.totalDrivers ? Math.round((drvToxOk / s.totalDrivers) * 100) : 100;

  return `
    <section class="maint-charts-grid">
      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Conformidade GR Geral</div>
            <div class="maint-chart-sub">${s.totalUnits} veículos e ${s.totalDrivers} motoristas</div>
          </div>
          ${s.totalBloq > 0 ? `<span class="badge badge-red">${s.totalBloq} bloqueado${s.totalBloq === 1 ? '' : 's'}</span>` : `<span class="badge badge-green">Sem bloqueios</span>`}
        </div>
        <div class="maint-donut-row">
          ${renderSvgDonut([
            { value: s.totalAptos, color: '#10b981' },
            { value: s.totalPend, color: '#f59e0b' },
            { value: s.totalBloq, color: '#ef4444' }
          ], `${aptosPct}%`, 'Aptos GR')}
          <div class="maint-chart-legend">
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#10b981;"></span>Liberados / Aptos</span>
              <strong>${s.totalAptos}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#f59e0b;"></span>Pendências</span>
              <strong>${s.totalPend}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#ef4444;"></span>Bloqueados GR</span>
              <strong>${s.totalBloq}</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Checklists de Risco</div>
            <div class="maint-chart-sub">Inspeções de rastreador e travas</div>
          </div>
          <span class="badge ${(s.chkPendentes + s.chkSem) > 0 ? 'badge-amber' : 'badge-green'}">${s.chkEmDia}/${s.totalUnits} em dia</span>
        </div>
        <div class="maint-donut-row">
          ${renderSvgDonut([
            { value: s.chkEmDia, color: '#7c3aed' },
            { value: s.chkPendentes, color: '#f59e0b' },
            { value: s.chkSem, color: '#94a3b8' }
          ], `${chkPct}%`, 'Em dia')}
          <div class="maint-chart-legend">
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#7c3aed;"></span>100% OK e válidos</span>
              <strong>${s.chkEmDia}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#f59e0b;"></span>Pendentes / Vencendo</span>
              <strong>${s.chkPendentes}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#94a3b8;"></span>Sem checklist</span>
              <strong>${s.chkSem}</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Rastreamento &amp; Fichas</div>
            <div class="maint-chart-sub">Telemetria, pesquisas e exames</div>
          </div>
        </div>
        <div class="maint-bar-list">
          <div class="maint-bar-item">
            <div class="maint-bar-top">
              <span>Rastreadores com Sinal OK</span>
              <strong>${s.sinalOk}/${s.totalUnits}</strong>
            </div>
            <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${sinalPct}%; background:#10b981;"></div></div>
          </div>
          <div class="maint-bar-item">
            <div class="maint-bar-top">
              <span>Motoristas Liberados (GR)</span>
              <strong>${s.driversAptos}/${s.totalDrivers}</strong>
            </div>
            <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${pesqPct}%; background:#7c3aed;"></div></div>
          </div>
          <div class="maint-bar-item">
            <div class="maint-bar-top">
              <span>Toxicológicos Válidos</span>
              <strong>${drvToxOk}/${s.totalDrivers}</strong>
            </div>
            <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${drvToxPct}%; background:#0284c7;"></div></div>
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderGrDriverCardHtml(m, options = {}) {
  const { showBadgeType = false, showPendingPanel = false } = options;
  const r = getDriverGrReadiness(m);
  const gr = r.gr;
  const eff = getEffectiveMotoristaStatus(m);
  const opLabel = eff === 'em_viagem' ? 'Em Viagem' : (eff === 'carregado' ? 'Carregado' : (eff === 'folga' ? 'Em Folga' : 'Disponível'));
  const infoTriggerHtml = renderGrDriverInfoTrigger(m, r);
  const canApproveDriver = r.level !== 'apto' && getDriverGrReadiness({ ...m, gr: { ...gr, status: 'apto' } }).level === 'apto';

  const menuHtml = renderCardMenu([
    ...(r.level !== 'apto' ? [{ label: 'Aprovar / Liberar Motorista GR', iconName: 'check', onClick: `aprovarMotoristaGr('${m.id}')` }] : []),
    { label: 'Editar Ficha GR', iconName: 'shield', onClick: `openModal('gr_editar_motorista', '${m.id}')` },
    { label: 'Registrar Ocorrência GR', iconName: 'note', onClick: `openModal('gr_ocorrencia', 'motorista:${m.id}')` },
    { label: 'Histórico (Folgas / Viagens)', iconName: 'history', onClick: `openDriverHistoryModal('${m.id}')` },
    { label: 'Imprimir Ficha GR (PDF)', iconName: 'printer', onClick: `printOrderSheet('gr_motorista', '${m.id}')` },
    { divider: true },
    { label: 'Editar Cadastro Motorista', iconName: 'edit', onClick: `openModal('editar_motorista', '${m.id}')` }
  ]);

  return `
    <article class="resource-card ${r.level === 'bloqueado' ? 'has-gr-block' : ''}">
      <div>
        <div class="resource-header">
          <div class="resource-title-group">
            <div class="resource-name">${escapeHtml(m.nome)} ${showBadgeType ? '<span class="badge badge-blue">Motorista</span> ' : ''}<span class="badge badge-gray">CNH ${escapeHtml(m.cnh)}</span></div>
          </div>
          <div class="card-header-right">
            ${infoTriggerHtml}
            <span class="badge ${r.badgeClass}">${escapeHtml(r.label)}</span>
            ${menuHtml}
          </div>
        </div>
        <div class="resource-meta">${escapeHtml(opLabel)}${gr.cpf ? ` • CPF ${escapeHtml(gr.cpf)}` : ''}</div>

        <div class="gr-sheet-grid" style="margin-top:8px;">
          <div class="gr-sheet-cell">
            <span class="gr-sheet-lbl">Gerenciadora</span>
            <span class="gr-sheet-val">${escapeHtml(gr.gerenciadora || 'Não informada')}</span>
          </div>
          <div class="gr-sheet-cell">
            <span class="gr-sheet-lbl">Pesquisa GR</span>
            <span class="gr-sheet-val ${r.pesq.pillClass}">${escapeHtml(r.pesq.shortText)}</span>
          </div>
          <div class="gr-sheet-cell">
            <span class="gr-sheet-lbl">Validade CNH</span>
            <span class="gr-sheet-val ${r.cnh.pillClass}">${escapeHtml(r.cnh.shortText)}</span>
          </div>
          <div class="gr-sheet-cell">
            <span class="gr-sheet-lbl">Toxicológico</span>
            <span class="gr-sheet-val ${r.tox.pillClass}">${escapeHtml(r.tox.shortText)}</span>
          </div>
        </div>
      </div>

      ${showPendingPanel ? `
        <div class="card-services-panel">
          <div class="card-services-head">
            <span class="card-services-title">
              Pendências da Ficha
              <span class="badge ${r.level === 'bloqueado' ? 'badge-red' : 'badge-amber'}">${r.reasons.length || 1}</span>
            </span>
            <div class="card-services-actions">
              ${canApproveDriver ? `<button type="button" class="card-approve-btn" onclick="aprovarMotoristaGr('${m.id}')" title="Aprovar e liberar motorista no GR">✓ Aprovar</button>` : ''}
              <button type="button" class="linked-link-btn" onclick="openModal('gr_editar_motorista', '${m.id}')" title="Atualizar datas e aprovar ficha GR">
                Editar Ficha
              </button>
            </div>
          </div>
          <div class="card-services-list">
            ${(r.reasons.length ? r.reasons : ['Ficha aguardando aprovação no GR']).map(reason => `
              <div class="card-svc-row">
                <span class="card-svc-desc" style="color:${r.level === 'bloqueado' ? '#fca5a5' : '#fcd34d'}; font-weight:600;">• ${escapeHtml(reason)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      ` : `
        <div class="gr-tech-chips">
          ${gr.mopp ? '<span class="gr-tech-chip">MOPP OK</span>' : ''}
          ${gr.cursoBlindado ? '<span class="gr-tech-chip">Curso Blindados OK</span>' : ''}
          ${r.reasons.length ? `<span class="badge ${r.level === 'bloqueado' ? 'badge-red' : 'badge-amber'}">${escapeHtml(r.reasons[0])}</span>` : ''}
        </div>
      `}
    </article>
  `;
}

function renderGrPainel() {
  const pendingVehCards = getAllGrUnits().filter(item => {
    const r = item.readiness;
    if (r.level === 'apto' && r.chkStatus === 'em_dia') return false;
    if (subpanelFilter === 'motoristas') return false;
    if (subpanelFilter === 'bloqueado' && r.level !== 'bloqueado') return false;
    if (!searchTerm) return true;
    const mot = item.kind === 'cavalo'
      ? (getActiveVehicleForCavalo(item.unit.id)?.motoristaId ? getMotoristaById(getActiveVehicleForCavalo(item.unit.id).motoristaId) : (item.unit.motoristaId ? getMotoristaById(item.unit.motoristaId) : null))
      : (item.unit.motoristaId ? getMotoristaById(item.unit.motoristaId) : null);
    const hay = [item.placa, item.categoria, item.modelo, r.gr.rastreadorPrincipal, r.gr.idRastreador, r.label, mot?.nome, ...(r.reasons || [])].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  }).map(item => {
    const { kind, unit, categoria, placa, modelo, inMaintenance, readiness } = item;
    const sig = getGrSignalBadgeInfo(readiness.gr.sinalStatus);
    const opStatus = getUnitReadOnlyStatusInfo(unit, kind);
    const infoTriggerHtml = renderGrVehicleInfoTrigger(unit, kind, readiness);

    let linkedDriver = null;
    if (kind === 'cavalo') {
      const linkedV = getActiveVehicleForCavalo(unit.id);
      linkedDriver = linkedV?.motoristaId ? getMotoristaById(linkedV.motoristaId) : (unit.motoristaId ? getMotoristaById(unit.motoristaId) : null);
    } else if (unit.motoristaId) {
      linkedDriver = getMotoristaById(unit.motoristaId);
    }
    const driverGr = linkedDriver ? getDriverGrReadiness(linkedDriver) : null;

    const fichaReasons = [];
    if (readiness.gr.status === 'bloqueado') fichaReasons.push('Ficha GR bloqueada');
    if (readiness.gr.sinalStatus !== 'ok') fichaReasons.push(sig.label);
    if (readiness.anttDate.expired) fichaReasons.push(`ANTT ${readiness.anttDate.text}`);
    if (readiness.gr.status === 'pendente' && readiness.chkStatus === 'em_dia') fichaReasons.push('Ficha marcada como Pendência GR');

    const needsGrApproval = readiness.chkStatus !== 'em_dia' || readiness.gr.status !== 'apto';
    const menuHtml = renderCardMenu([
      ...(needsGrApproval ? [{ label: 'Aprovar Checklist / Liberar GR', iconName: 'check', onClick: `aprovarChecklistGr('${kind}', '${unit.id}')` }] : []),
      { label: `Gerenciar Checklist (${readiness.chkSummary.okCount}/${readiness.chkSummary.total})`, iconName: 'shield', onClick: `openModal('gr_checklist', '${kind}:${unit.id}')` },
      { label: 'Editar Ficha GR do Veículo', iconName: 'edit', onClick: `openModal('gr_editar_veiculo', '${kind}:${unit.id}')` },
      { label: 'Registrar Ocorrência GR', iconName: 'note', onClick: `openModal('gr_ocorrencia', '${kind}:${unit.id}')` },
      { label: 'Imprimir Ficha / Checklist GR', iconName: 'printer', onClick: `printOrderSheet('gr_veiculo', '${kind}:${unit.id}')` },
      { divider: true },
      { label: 'Ver no Histórico GR', iconName: 'history', onClick: `switchView('gr_historico')` }
    ]);

    const cardHtml = `
      <article class="resource-card ${readiness.level === 'bloqueado' ? 'has-gr-block' : ''}">
        <div>
          <div class="resource-header">
            <div class="resource-title-group">
              <div class="resource-name">${escapeHtml(placa)} <span class="badge ${categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(categoria)}">${escapeHtml(categoria)}</span></div>
            </div>
            <div class="card-header-right">
              ${infoTriggerHtml}
              <span class="badge ${readiness.badgeClass}">${escapeHtml(readiness.label)}</span>
              ${menuHtml}
            </div>
          </div>
          <div class="resource-meta">${escapeHtml(modelo || 'Frota')} • <span style="color:var(--text-muted);">${inMaintenance ? 'Na Oficina' : escapeHtml(opStatus.label)}</span></div>

          <div class="meta-pills-row">
            <span class="meta-pill ${sig.cellClass}">${icon('shield', 12)} ${escapeHtml(sig.label)}</span>
            <span class="meta-pill ${readiness.chkDate.pillClass}">${icon('calendar', 12)} Chk: ${escapeHtml(readiness.chkDate.shortText)}</span>
            ${linkedDriver ? `<span class="meta-pill ${driverGr.level === 'bloqueado' ? 'danger' : (driverGr.level === 'pendente' ? 'warn' : 'ok')}">${icon('user', 12)} ${escapeHtml(linkedDriver.nome)} (${escapeHtml(driverGr.label)})</span>` : ''}
          </div>
        </div>

        ${renderExposedGrChecklist(kind, unit.id, readiness)}

        ${fichaReasons.length ? `
          <div class="gr-tech-chips" style="align-items:center; justify-content:space-between;">
            <span class="badge ${readiness.level === 'bloqueado' ? 'badge-red' : 'badge-amber'}">Ficha: ${escapeHtml(fichaReasons[0])}</span>
            <button type="button" class="linked-link-btn" onclick="openModal('gr_editar_veiculo', '${kind}:${unit.id}')">Editar Ficha</button>
          </div>
        ` : ''}
      </article>
    `;

    return { severity: readiness.level === 'bloqueado' ? 0 : 1, html: cardHtml };
  });

  const pendingDriverCards = (state.motoristas || []).filter(m => {
    const r = getDriverGrReadiness(m);
    if (r.level === 'apto') return false;
    if (subpanelFilter === 'veiculos') return false;
    if (subpanelFilter === 'bloqueado' && r.level !== 'bloqueado') return false;
    if (!searchTerm) return true;
    const hay = [m.nome, m.cnh, r.gr.cpf, r.gr.gerenciadora, r.gr.protocolo, r.gr.obs, r.label, ...(r.reasons || [])].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  }).map(m => {
    const r = getDriverGrReadiness(m);
    return {
      severity: r.level === 'bloqueado' ? 0 : 1,
      html: renderGrDriverCardHtml(m, { showBadgeType: true, showPendingPanel: true })
    };
  });

  const entries = [...pendingVehCards, ...pendingDriverCards].sort((a, b) => a.severity - b.severity);

  const chartsHtml = renderGrCharts();
  if (!entries.length) {
    const emptyMsg = (subpanelFilter === 'todos' && !searchTerm)
      ? 'Tudo liberado no GR! Nenhum veículo ou motorista com checklist ou ficha pendente de aprovação.'
      : 'Nenhuma pendência de Gerenciamento de Risco encontrada para este filtro.';
    return `${chartsHtml}<div class="empty-state">${emptyMsg}</div>`;
  }

  return `
    ${chartsHtml}
    <div class="subpanel-grid">
      ${entries.map(e => e.html).join('')}
    </div>
  `;
}

function renderGrChecklists() {
  const units = getAllGrUnits().filter(item => {
    const r = item.readiness;
    if (subpanelFilter === 'pendente' && r.chkStatus === 'em_dia') return false;
    if (subpanelFilter === 'em_dia' && r.chkStatus !== 'em_dia') return false;
    if (subpanelFilter === 'Cavalo' && item.categoria !== 'Cavalo') return false;
    if (subpanelFilter === 'motorizados' && !MOTORIZED_CARGO_CATEGORIES.includes(item.categoria)) return false;
    if (subpanelFilter === 'Carreta' && item.categoria !== 'Carreta') return false;
    if (!searchTerm) return true;
    const itemsText = (r.chkSummary.list || []).map(x => x.item).join(' ');
    const hay = [item.placa, item.categoria, item.modelo, r.gr.rastreadorPrincipal, r.gr.idRastreador, itemsText].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!units.length) {
    return '<div class="empty-state">Nenhum checklist encontrado com os filtros atuais.</div>';
  }

  return `
    <div class="subpanel-grid">
      ${units.map(item => {
        const { kind, unit, categoria, placa, modelo, readiness } = item;
        const sig = getGrSignalBadgeInfo(readiness.gr.sinalStatus);
        const infoTriggerHtml = renderGrVehicleInfoTrigger(unit, kind, readiness);

        const needsChkApproval = readiness.chkStatus !== 'em_dia' || readiness.gr.status !== 'apto';
        const menuHtml = renderCardMenu([
          ...(needsChkApproval ? [{ label: 'Aprovar Checklist / Liberar GR', iconName: 'check', onClick: `aprovarChecklistGr('${kind}', '${unit.id}')` }] : []),
          { label: 'Gerenciar Itens & Validade', iconName: 'shield', onClick: `openModal('gr_checklist', '${kind}:${unit.id}')` },
          { label: 'Aplicar Itens Padrão', iconName: 'check', onClick: `applyDefaultGrChecklist('${kind}', '${unit.id}')` },
          { label: 'Editar Ficha GR', iconName: 'edit', onClick: `openModal('gr_editar_veiculo', '${kind}:${unit.id}')` },
          { label: 'Registrar Ocorrência GR', iconName: 'note', onClick: `openModal('gr_ocorrencia', '${kind}:${unit.id}')` },
          { label: 'Imprimir Checklist GR (PDF)', iconName: 'printer', onClick: `printOrderSheet('gr_veiculo', '${kind}:${unit.id}')` }
        ]);

        return `
          <article class="resource-card ${readiness.level === 'bloqueado' ? 'has-gr-block' : ''}">
            <div>
              <div class="resource-header">
                <div class="resource-title-group">
                  <div class="resource-name">${escapeHtml(placa)} <span class="badge ${categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(categoria)}">${escapeHtml(categoria)}</span></div>
                </div>
                <div class="card-header-right">
                  ${infoTriggerHtml}
                  <span class="badge ${readiness.badgeClass}">${escapeHtml(readiness.label)}</span>
                  ${menuHtml}
                </div>
              </div>
              <div class="resource-meta">${escapeHtml(modelo || 'Veículo')} • ${escapeHtml(readiness.gr.rastreadorPrincipal || 'Sem rastreador')}</div>

              <div class="meta-pills-row">
                <span class="meta-pill ${sig.cellClass}">${icon('shield', 12)} ${escapeHtml(sig.label)}</span>
                <span class="meta-pill ${readiness.chkDate.pillClass}">${icon('calendar', 12)} ${escapeHtml(readiness.chkDate.text)}</span>
              </div>
            </div>

            ${renderExposedGrChecklist(kind, unit.id, readiness)}
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderGrMotoristas() {
  const list = (state.motoristas || []).filter(m => {
    const r = getDriverGrReadiness(m);
    if (subpanelFilter === 'apto' && r.level !== 'apto') return false;
    if (subpanelFilter === 'pendente' && r.level !== 'pendente') return false;
    if (subpanelFilter === 'bloqueado' && r.level !== 'bloqueado') return false;
    if (!searchTerm) return true;
    const hay = [m.nome, m.cnh, r.gr.cpf, r.gr.gerenciadora, r.gr.protocolo, r.gr.obs, r.label].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) {
    return '<div class="empty-state">Nenhum motorista encontrado na ficha GR.</div>';
  }

  return `
    <div class="subpanel-grid">
      ${list.map(m => renderGrDriverCardHtml(m)).join('')}
    </div>
  `;
}

function renderGrVeiculos() {
  const units = getAllGrUnits().filter(item => {
    const r = item.readiness;
    if (subpanelFilter === 'apto' && r.level !== 'apto') return false;
    if (subpanelFilter === 'pendente' && r.level !== 'pendente') return false;
    if (subpanelFilter === 'bloqueado' && r.level !== 'bloqueado') return false;
    if (subpanelFilter === 'sem_sinal' && r.gr.sinalStatus === 'ok') return false;
    if (!searchTerm) return true;
    const hay = [
      item.placa, item.categoria, item.modelo,
      r.gr.rastreadorPrincipal, r.gr.idRastreador, r.gr.redundanciaIsca, r.gr.antt,
      ...(r.gr.tecnologias || [])
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!units.length) {
    return '<div class="empty-state">Nenhum veículo encontrado na ficha GR.</div>';
  }

  return `
    <div class="subpanel-grid">
      ${units.map(item => {
        const { kind, unit, categoria, placa, modelo, readiness } = item;
        const gr = readiness.gr;
        const sig = getGrSignalBadgeInfo(gr.sinalStatus);
        const docInfo = getDocExpirationInfo(unit.docVencimento);
        const infoTriggerHtml = renderGrVehicleInfoTrigger(unit, kind, readiness);

        const needsVehApproval = readiness.chkStatus !== 'em_dia' || readiness.gr.status !== 'apto';
        const menuHtml = renderCardMenu([
          ...(needsVehApproval ? [{ label: 'Aprovar Checklist / Liberar GR', iconName: 'check', onClick: `aprovarChecklistGr('${kind}', '${unit.id}')` }] : []),
          { label: 'Editar Ficha GR do Veículo', iconName: 'shield', onClick: `openModal('gr_editar_veiculo', '${kind}:${unit.id}')` },
          { label: `Checklist GR (${readiness.chkSummary.okCount}/${readiness.chkSummary.total})`, iconName: 'check', onClick: `openModal('gr_checklist', '${kind}:${unit.id}')` },
          { label: 'Registrar Ocorrência GR', iconName: 'note', onClick: `openModal('gr_ocorrencia', '${kind}:${unit.id}')` },
          { label: 'Imprimir Ficha GR (PDF)', iconName: 'printer', onClick: `printOrderSheet('gr_veiculo', '${kind}:${unit.id}')` },
          { divider: true },
          { label: 'Editar Cadastro Base', iconName: 'edit', onClick: kind === 'cavalo' ? `openModal('editar_cavalo', '${unit.id}')` : `openModal('editar_veiculo', '${unit.id}')` }
        ]);

        return `
          <article class="resource-card ${readiness.level === 'bloqueado' ? 'has-gr-block' : ''}">
            <div>
              <div class="resource-header">
                <div class="resource-title-group">
                  <div class="resource-name">${escapeHtml(placa)} <span class="badge ${categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(categoria)}">${escapeHtml(categoria)}</span></div>
                </div>
                <div class="card-header-right">
                  ${infoTriggerHtml}
                  <span class="badge ${readiness.badgeClass}">${escapeHtml(readiness.label)}</span>
                  ${menuHtml}
                </div>
              </div>
              <div class="resource-meta">${escapeHtml(modelo || 'Frota')} • ${escapeHtml(docInfo.text)}</div>

              <div class="gr-sheet-grid" style="margin-top:8px;">
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Rastreador</span>
                  <span class="gr-sheet-val">${escapeHtml(gr.rastreadorPrincipal || 'Não instalado')}</span>
                </div>
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Comunicação</span>
                  <span class="gr-sheet-val ${sig.cellClass}">${escapeHtml(sig.label)}</span>
                </div>
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Isca / Redund.</span>
                  <span class="gr-sheet-val">${escapeHtml(gr.redundanciaIsca || '—')}</span>
                </div>
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">ANTT / RNTRC</span>
                  <span class="gr-sheet-val ${readiness.anttDate.pillClass}">${escapeHtml(gr.antt || readiness.anttDate.shortText)}</span>
                </div>
              </div>
            </div>

            <div class="gr-tech-chips">
              ${(gr.tecnologias || []).length
                ? gr.tecnologias.map(t => `<span class="gr-tech-chip">${escapeHtml(t)}</span>`).join('')
                : '<span class="info-row-muted">Nenhuma tecnologia informada</span>'}
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderGrHistorico() {
  const logs = (state.grHistorico || []).filter(l => {
    if (subpanelFilter === 'checklist' && l.tipo !== 'checklist') return false;
    if (subpanelFilter === 'ficha' && l.tipo !== 'ficha_motorista' && l.tipo !== 'ficha_veiculo') return false;
    if (subpanelFilter === 'ocorrencia' && l.tipo !== 'ocorrencia') return false;
    if (!searchTerm) return true;
    const hay = [l.alvo, l.acao, l.resumo, l.usuario, l.status].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!logs.length) {
    return '<div class="empty-state">Nenhum registro no histórico de Gerenciamento de Risco ainda.</div>';
  }

  return `
    <div class="admin-shell">
      <div class="data-table-card">
        <div class="data-table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Data / Hora</th>
                <th>Alvo (Veículo / Motorista)</th>
                <th>Ação GR</th>
                <th>Parecer</th>
                <th>Resumo / Detalhes</th>
                <th>Responsável</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map(l => {
                const stBadge = l.status === 'bloqueado'
                  ? '<span class="badge badge-red">Bloqueado</span>'
                  : (l.status === 'pendente' ? '<span class="badge badge-amber">Pendência</span>' : '<span class="badge badge-green">Apto GR</span>');
                return `
                  <tr>
                    <td style="color:var(--text-muted); white-space:nowrap;">${escapeHtml(l.data)}</td>
                    <td><strong>${escapeHtml(l.alvo)}</strong></td>
                    <td>${escapeHtml(l.acao)}</td>
                    <td>${stBadge}</td>
                    <td style="max-width:320px;">${escapeHtml(l.resumo || '')}</td>
                    <td>@${escapeHtml(l.usuario || 'gr')}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// ======================================================
// MÓDULO COMPRAS & SUPRIMENTOS + EXPORTAÇÃO / IMPRESSÃO
// ======================================================
function requireSectorAccess(sector, actionLabel = 'executar esta ação') {
  if (canEditSector(sector)) return true;
  const u = getLoggedUser();
  const roleLabel = getRoleInfo(u?.perfil).label;
  showToast(`Perfil "${roleLabel}" não tem permissão para ${actionLabel}.`);
  return false;
}

function formatCurrencyBRL(val) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function getComprasStageInfo(status) {
  if (status === 'solicitada') return { label: 'Solicitada', badgeClass: 'badge-amber', stepIndex: 0 };
  if (status === 'cotacao') return { label: 'Em Cotação', badgeClass: 'badge-blue', stepIndex: 1 };
  if (status === 'aprovada') return { label: 'OC Aprovada', badgeClass: 'badge-purple', stepIndex: 2 };
  if (status === 'transito') return { label: 'Em Trânsito', badgeClass: 'badge-teal', stepIndex: 3 };
  if (status === 'entregue') return { label: 'Entregue', badgeClass: 'badge-green', stepIndex: 4 };
  return { label: 'Cancelada', badgeClass: 'badge-gray', stepIndex: -1 };
}

function getComprasUrgencyInfo(urgencia) {
  if (urgencia === 'parado') return { label: 'Veículo Parado', badgeClass: 'badge-red' };
  if (urgencia === 'preventiva') return { label: 'Preventiva', badgeClass: 'badge-gray' };
  return { label: 'Normal', badgeClass: 'badge-amber' };
}

function getCompraById(id) {
  return (state.compras || []).find(c => c.id === id) || null;
}

function getFornecedorById(id) {
  return (state.fornecedores || []).find(f => f.id === id) || null;
}

function generateNextOcNumber() {
  const yr = new Date().getFullYear();
  let maxSeq = 0;
  (state.compras || []).forEach(c => {
    const m = String(c.numero || '').match(/(\d+)$/);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]) || 0);
  });
  return `OC-${yr}-${String(maxSeq + 1).padStart(3, '0')}`;
}

function recordComprasHistorico(entry) {
  if (!Array.isArray(state.comprasHistorico)) state.comprasHistorico = [];
  state.comprasHistorico.unshift({
    id: genId('ch'),
    data: formatNow(),
    usuario: getCurrentUser() || 'compras',
    valor: 0,
    fornecedor: '',
    ...entry
  });
  if (state.comprasHistorico.length > 250) {
    state.comprasHistorico = state.comprasHistorico.slice(0, 250);
  }
}

function getActivePurchasesForUnit(kind, unitId) {
  return (state.compras || []).filter(c =>
    c.kind === kind &&
    c.unitId === unitId &&
    !['entregue', 'cancelada'].includes(c.status)
  );
}

function renderUnitComprasAlertTrigger(kind, unitId, includeLinkedCavalo = false) {
  const list = [...getActivePurchasesForUnit(kind, unitId)];
  if (includeLinkedCavalo && kind === 'veiculo') {
    const v = getVehicleById(unitId);
    if (v?.cavaloId) {
      getActivePurchasesForUnit('cavalo', v.cavaloId).forEach(item => {
        if (!list.some(x => x.id === item.id)) list.push(item);
      });
    }
  }
  if (!list.length) return '';

  const hasCritical = list.some(c => c.urgencia === 'parado' || (c.previsaoEntrega && getDeadlineStatusInfo(c.previsaoEntrega).overdue));
  const titleHint = list.map(c => `${c.numero} (${getComprasStageInfo(c.status).label}): ${c.item}`).join(' | ');
  const targetNav = currentModule === 'manutencao'
    ? `openModal('solicitar_compra', '${kind}:${unitId}')`
    : `switchView('compras_painel')`;
  const targetBtnText = currentModule === 'manutencao' ? '+ Nova Requisição de Peça' : 'Abrir Painel Compras';

  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="compras-alert-icon-btn ${hasCritical ? 'critical' : ''}" title="${escapeHtml(titleHint)}" aria-label="Compras de peças pendentes">
        ${icon('bag', 13)}
      </button>
      <div class="maint-notif-popover is-compras" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>Peças / Compras em Aberto (${list.length})</span>
          <span class="badge ${hasCritical ? 'badge-red' : 'badge-teal'}">${hasCritical ? 'Urgente' : 'Em andamento'}</span>
        </div>
        <div class="maint-notif-popover-list">
          ${list.map(c => {
            const st = getComprasStageInfo(c.status);
            const eta = c.previsaoEntrega ? getDeadlineStatusInfo(c.previsaoEntrega) : null;
            return `
              <div class="maint-notif-popover-item">
                <div class="maint-notif-popover-src">
                  <span>${escapeHtml(c.numero)} • ${escapeHtml(st.label)}</span>
                  <span class="badge ${st.badgeClass}">${escapeHtml(c.quantidade)} ${escapeHtml(c.unidade)}</span>
                </div>
                <div class="maint-notif-popover-motivo">${escapeHtml(c.item)}</div>
                <div class="maint-notif-popover-sub">
                  ${c.fornecedorNome ? `${escapeHtml(c.fornecedorNome)} • ` : ''}${eta ? `Prev. ${formatDateShortBR(c.previsaoEntrega)}` : 'Sem previsão'}
                </div>
              </div>
            `;
          }).join('')}
        </div>
        <div class="maint-popover-footer">
          <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); switchView('compras_painel')">
            ${icon('bag', 12)} Ver em Compras
          </button>
          ${currentModule === 'manutencao' ? `
            <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); ${targetNav}">
              + Pedir Peça
            </button>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

function getCotacaoTotal(q, qty = 1) {
  return (Math.max(0, Number(q?.valorUnit) || 0) * Math.max(1, Number(qty) || 1)) + Math.max(0, Number(q?.frete) || 0);
}

function getCompraEstimatedValue(c) {
  if (c.valorAprovado > 0) return c.valorAprovado;
  const winner = (c.cotacoes || []).find(q => q.escolhida) || (c.cotacoes || [])[0];
  return winner ? getCotacaoTotal(winner, c.quantidade) : 0;
}

function getComprasDashboardStats() {
  const all = state.compras || [];
  const ativasList = all.filter(c => !['entregue', 'cancelada'].includes(c.status));
  const entreguesList = all.filter(c => c.status === 'entregue');
  const canceladas = all.filter(c => c.status === 'cancelada').length;

  const solicitadas = ativasList.filter(c => c.status === 'solicitada').length;
  const cotacoes = ativasList.filter(c => c.status === 'cotacao').length;
  const aprovadas = ativasList.filter(c => c.status === 'aprovada').length;
  const transito = ativasList.filter(c => c.status === 'transito').length;
  const veiculosParados = ativasList.filter(c => c.urgencia === 'parado').length;

  let noPrazo = 0;
  let atrasadas = 0;
  let activeOverdue = 0;

  entreguesList.forEach(c => {
    if (!c.previsaoEntrega || !c.entregueEm) return;
    const dl = getDeadlineStatusInfo(c.previsaoEntrega, c.entregueEm);
    if (dl.overdue) atrasadas += 1;
    else noPrazo += 1;
  });

  ativasList.forEach(c => {
    if (c.previsaoEntrega && getDeadlineStatusInfo(c.previsaoEntrega).overdue) activeOverdue += 1;
  });

  const slaTotal = noPrazo + atrasadas;
  const slaPct = slaTotal ? Math.round((noPrazo / slaTotal) * 100) : null;

  const valorAberto = ativasList.reduce((acc, c) => acc + getCompraEstimatedValue(c), 0);
  const valorConcluido = entreguesList.reduce((acc, c) => acc + (c.valorAprovado || getCompraEstimatedValue(c)), 0);

  const deliveryTimes = entreguesList
    .filter(c => c.solicitadaEm && c.entregueEm)
    .map(c => Math.max(0, new Date(c.entregueEm).getTime() - new Date(c.solicitadaEm).getTime()));
  const avgEntregaMs = deliveryTimes.length
    ? Math.round(deliveryTimes.reduce((a, b) => a + b, 0) / deliveryTimes.length)
    : 0;

  const costByUnit = {};
  all.filter(c => c.status !== 'cancelada').forEach(c => {
    const val = c.status === 'entregue' ? (c.valorAprovado || getCompraEstimatedValue(c)) : getCompraEstimatedValue(c);
    if (!val) return;
    const key = c.placaLabel || 'Estoque Geral';
    costByUnit[key] = (costByUnit[key] || 0) + val;
  });
  const topVeiculos = Object.entries(costByUnit)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  return {
    total: all.length,
    ativas: ativasList.length,
    solicitadas,
    cotacoes,
    aprovadas,
    transito,
    entregues: entreguesList.length,
    canceladas,
    veiculosParados,
    noPrazo,
    atrasadas,
    activeOverdue,
    slaPct,
    valorAberto,
    valorConcluido,
    avgEntregaMs,
    topVeiculos
  };
}

function renderComprasCharts() {
  const s = getComprasDashboardStats();
  const urgNormal = (state.compras || []).filter(c => !['entregue', 'cancelada'].includes(c.status) && c.urgencia === 'normal').length;
  const urgPrev = (state.compras || []).filter(c => !['entregue', 'cancelada'].includes(c.status) && c.urgencia === 'preventiva').length;
  const totalAtivas = Math.max(1, s.ativas);
  const paradosPct = s.ativas ? Math.round((s.veiculosParados / totalAtivas) * 100) : 0;
  const slaCenter = s.slaPct !== null ? `${s.slaPct}%` : (s.ativas ? `${s.ativas}` : '—');
  const slaSub = s.slaPct !== null ? 'No prazo' : 'Em aberto';

  const maxSpend = s.topVeiculos.length ? s.topVeiculos[0][1] : 1;

  return `
    <section class="maint-charts-grid">
      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">SLA &amp; Fluxo de Compras</div>
            <div class="maint-chart-sub">Entregas de peças vs solicitações abertas</div>
          </div>
          ${s.activeOverdue > 0
            ? `<span class="badge badge-red">${s.activeOverdue} atrasada${s.activeOverdue === 1 ? '' : 's'}</span>`
            : `<span class="badge badge-green">Prazo em dia</span>`}
        </div>
        <div class="maint-donut-row">
          ${renderSvgDonut(
            (s.noPrazo + s.atrasadas) > 0
              ? [{ value: s.noPrazo, color: '#10b981' }, { value: s.atrasadas, color: '#ef4444' }]
              : [{ value: s.solicitadas + s.cotacoes, color: '#f59e0b' }, { value: s.aprovadas + s.transito, color: '#0d9488' }],
            slaCenter,
            slaSub
          )}
          <div class="maint-chart-legend">
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#f59e0b;"></span>Solicitadas / Cotação</span>
              <strong>${s.solicitadas + s.cotacoes}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#0d9488;"></span>Aprovadas / Trânsito</span>
              <strong>${s.aprovadas + s.transito}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#10b981;"></span>Entregues (No Prazo)</span>
              <strong>${s.entregues} (${s.noPrazo})</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Impacto na Oficina</div>
            <div class="maint-chart-sub">Prioridade das requisições ativas</div>
          </div>
          <span class="badge ${s.veiculosParados > 0 ? 'badge-red' : 'badge-green'}">${s.veiculosParados} veíc. parado${s.veiculosParados === 1 ? '' : 's'}</span>
        </div>
        <div class="maint-donut-row">
          ${renderSvgDonut([
            { value: s.veiculosParados, color: '#ef4444' },
            { value: urgNormal, color: '#f59e0b' },
            { value: urgPrev, color: '#64748b' }
          ], `${paradosPct}%`, 'Parados')}
          <div class="maint-chart-legend">
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#ef4444;"></span>Veículo Parado</span>
              <strong>${s.veiculosParados}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#f59e0b;"></span>Urgência Normal</span>
              <strong>${urgNormal}</strong>
            </div>
            <div class="maint-legend-item">
              <span class="maint-legend-left"><span class="maint-legend-dot" style="background:#64748b;"></span>Preventiva / Estoque</span>
              <strong>${urgPrev}</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="maint-chart-card">
        <div class="maint-chart-head">
          <div>
            <div class="maint-chart-title">Custos &amp; Tempo Médio</div>
            <div class="maint-chart-sub">Comprometido: ${formatCurrencyBRL(s.valorAberto)} • Pago: ${formatCurrencyBRL(s.valorConcluido)}</div>
          </div>
          <span class="badge badge-teal">${s.avgEntregaMs ? `Média ${formatDaysCompact(s.avgEntregaMs)}` : 'Sem média'}</span>
        </div>
        <div class="maint-bar-list">
          ${s.topVeiculos.length ? s.topVeiculos.map(([label, val]) => {
            const pct = Math.min(100, Math.max(8, Math.round((val / maxSpend) * 100)));
            const shortLbl = label.split(String.fromCharCode(40))[0].trim();
            return `
              <div class="maint-bar-item">
                <div class="maint-bar-top">
                  <span>${escapeHtml(shortLbl)}</span>
                  <strong>${escapeHtml(formatCurrencyBRL(val))}</strong>
                </div>
                <div class="maint-bar-track"><div class="maint-bar-fill" style="width:${pct}%; background:#0d9488;"></div></div>
              </div>
            `;
          }).join('') : '<div class="empty-state" style="padding:12px;">Lance cotações ou valores para visualizar o ranking de custos.</div>'}
        </div>
      </div>
    </section>
  `;
}

function renderComprasInfoTrigger(c) {
  const estVal = getCompraEstimatedValue(c);
  const etaInfo = c.previsaoEntrega ? getDeadlineStatusInfo(c.previsaoEntrega, c.entregueEm) : null;
  return `
    <div class="maint-notif-trigger" onclick="toggleMaintNotif(this, event)">
      <button type="button" class="maint-info-icon-btn" title="Ver detalhes da requisição de compra" aria-label="Detalhes da requisição">
        ${icon('info', 13)}
      </button>
      <div class="maint-notif-popover is-info" onclick="event.stopPropagation()">
        <div class="maint-notif-popover-title">
          <span>${escapeHtml(c.numero)} — Detalhes</span>
          <span class="badge ${getComprasUrgencyInfo(c.urgencia).badgeClass}">${escapeHtml(getComprasUrgencyInfo(c.urgencia).label)}</span>
        </div>
        <div class="maint-popover-rows">
          <div class="maint-popover-row">
            <span class="maint-popover-row-label">Solicitado por</span>
            <span class="maint-popover-row-val">${formatDateTimeBR(c.solicitadaEm)} • @${escapeHtml(c.solicitadoPor || 'manutencao')}</span>
          </div>
          ${c.servicoDesc ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Serviço Oficina</span>
              <span class="maint-popover-row-val">${escapeHtml(c.servicoDesc)}</span>
            </div>
          ` : ''}
          ${c.fornecedorNome ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Fornecedor</span>
              <span class="maint-popover-row-val">${escapeHtml(c.fornecedorNome)}${estVal ? ` • ${escapeHtml(formatCurrencyBRL(estVal))}` : ''}</span>
            </div>
          ` : ''}
          ${c.nfNumero ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Nota Fiscal</span>
              <span class="maint-popover-row-val">${escapeHtml(c.nfNumero)}</span>
            </div>
          ` : ''}
          ${etaInfo ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Previsão / SLA</span>
              <span class="maint-popover-row-val">${escapeHtml(etaInfo.text)}</span>
            </div>
          ` : ''}
          ${c.obs ? `
            <div class="maint-popover-row">
              <span class="maint-popover-row-label">Observações</span>
              <span class="maint-popover-row-val">${escapeHtml(c.obs)}</span>
            </div>
          ` : ''}
        </div>
        <div class="maint-popover-footer">
          <button type="button" class="maint-popover-edit-btn" onclick="closeAllCardMenus(); printOrderSheet('oc', '${c.id}')">
            ${icon('printer', 12)} Imprimir OC
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderCompraCardHtml(c) {
  const st = getComprasStageInfo(c.status);
  const urg = getComprasUrgencyInfo(c.urgencia);
  const isArchived = c.status === 'entregue' || c.status === 'cancelada';
  const estVal = getCompraEstimatedValue(c);
  const etaInfo = c.previsaoEntrega ? getDeadlineStatusInfo(c.previsaoEntrega, c.entregueEm) : null;
  const infoTriggerHtml = renderComprasInfoTrigger(c);

  const stages = ['Solicitada', 'Cotação', 'OC Aprov.', 'Trânsito'];
  const stageBarHtml = c.status !== 'cancelada' ? `
    <div class="compras-stage-bar" aria-label="Progresso da compra">
      ${stages.map((lbl, idx) => {
        const cls = c.status === 'entregue' || idx < st.stepIndex
          ? 'done'
          : (idx === st.stepIndex ? 'current' : '');
        return `<div class="compras-stage-step ${cls}">${lbl}</div>`;
      }).join('')}
    </div>
  ` : '';

  const menuHtml = renderCardMenu([
    !isArchived ? { label: `Gerenciar Cotações (${(c.cotacoes || []).length})`, iconName: 'edit', onClick: `openModal('compras_cotacoes', '${c.id}')` } : null,
    ['solicitada', 'cotacao'].includes(c.status) ? { label: 'Aprovar Pedido / Emitir OC', iconName: 'check', onClick: `openModal('compras_aprovar', '${c.id}')` } : null,
    c.status === 'aprovada' ? { label: 'Marcar Em Trânsito (NF)', iconName: 'truck', onClick: `openModal('compras_transito', '${c.id}')` } : null,
    ['aprovada', 'transito'].includes(c.status) ? { label: 'Confirmar Entrega na Oficina', iconName: 'bag', onClick: `openModal('compras_receber', '${c.id}')` } : null,
    { label: 'Imprimir Ordem de Compra (PDF)', iconName: 'printer', onClick: `printOrderSheet('oc', '${c.id}')` },
    !isArchived ? { divider: true } : null,
    !isArchived ? { label: 'Cancelar Solicitação', iconName: 'trash', danger: true, onClick: `cancelarPedidoCompra('${c.id}')` } : null
  ]);

  let primaryActionsHtml = '';
  if (c.status === 'solicitada') {
    primaryActionsHtml = `
      <div class="compras-action-row">
        <button type="button" class="btn btn-sm btn-primary btn-flex" onclick="openModal('compras_cotacoes', '${c.id}')">+ Lançar Cotações</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="openModal('compras_aprovar', '${c.id}')">Aprovar Direto</button>
      </div>
    `;
  } else if (c.status === 'cotacao') {
    primaryActionsHtml = `
      <div class="compras-action-row">
        <button type="button" class="btn btn-sm btn-green btn-flex" onclick="openModal('compras_aprovar', '${c.id}')">✓ Aprovar / Emitir OC</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="openModal('compras_cotacoes', '${c.id}')">Cotações (${(c.cotacoes || []).length})</button>
      </div>
    `;
  } else if (c.status === 'aprovada') {
    primaryActionsHtml = `
      <div class="compras-action-row">
        <button type="button" class="btn btn-sm btn-blue btn-flex" onclick="openModal('compras_transito', '${c.id}')">Marcar Em Trânsito</button>
        <button type="button" class="btn btn-sm btn-green" onclick="openModal('compras_receber', '${c.id}')">✓ Recebido</button>
      </div>
    `;
  } else if (c.status === 'transito') {
    primaryActionsHtml = `
      <div class="compras-action-row">
        <button type="button" class="btn btn-sm btn-green btn-flex" onclick="openModal('compras_receber', '${c.id}')">✓ Confirmar Entrega na Oficina</button>
      </div>
    `;
  }

  return `
    <article class="resource-card ${!isArchived && c.urgencia === 'parado' ? 'has-solicit-alert' : ''}">
      <div>
        <div class="resource-header">
          <div class="resource-title-group">
            <div class="resource-name">${escapeHtml(c.numero)} <span class="badge ${urg.badgeClass}">${escapeHtml(urg.label)}</span></div>
          </div>
          <div class="card-header-right">
            ${infoTriggerHtml}
            <span class="badge ${st.badgeClass}">${escapeHtml(st.label)}</span>
            ${menuHtml}
          </div>
        </div>
        <div class="resource-meta">${escapeHtml(c.placaLabel)} • ${escapeHtml(c.categoriaPeca)}</div>

        <div class="meta-pills-row">
          <span class="meta-pill">${icon('box', 12)} ${c.quantidade} ${escapeHtml(c.unidade)}</span>
          ${estVal ? `<span class="meta-pill ok">${escapeHtml(formatCurrencyBRL(estVal))}</span>` : ''}
          ${etaInfo ? `<span class="meta-pill ${etaInfo.pillClass}">${icon('calendar', 12)} ${escapeHtml(etaInfo.shortText)}</span>` : ''}
          ${c.nfNumero ? `<span class="meta-pill">${icon('file', 12)} ${escapeHtml(c.nfNumero)}</span>` : ''}
        </div>
      </div>

      ${stageBarHtml}

      <div class="card-services-panel">
        <div class="card-services-head">
          <span class="card-services-title">${escapeHtml(c.item)}</span>
        </div>
        ${c.servicoDesc ? `<div class="info-row-muted">Serviço oficina: <strong>${escapeHtml(c.servicoDesc)}</strong></div>` : ''}
        ${(c.cotacoes || []).length ? `
          <div class="compras-quote-list">
            ${c.cotacoes.slice(0, 3).map(q => `
              <div class="compras-quote-row ${q.escolhida ? 'winner' : ''}">
                <span class="compras-quote-supplier">
                  ${q.escolhida ? '<span class="badge badge-green">Vencedora</span>' : ''}
                  <span>${escapeHtml(q.fornecedorNome)} (${q.prazoDias}d)</span>
                </span>
                <span class="compras-quote-price">${escapeHtml(formatCurrencyBRL(getCotacaoTotal(q, c.quantidade)))}</span>
              </div>
            `).join('')}
          </div>
        ` : (c.fornecedorNome ? `<div class="info-row-muted">Fornecedor: <strong>${escapeHtml(c.fornecedorNome)}</strong></div>` : '<div class="info-row-muted">Nenhuma cotação lançada ainda.</div>')}
      </div>

      ${primaryActionsHtml}
    </article>
  `;
}

function renderComprasPainel() {
  const list = (state.compras || []).filter(c => {
    if (['entregue', 'cancelada'].includes(c.status)) return false;
    if (subpanelFilter === 'parado' && c.urgencia !== 'parado') return false;
    if (['solicitada', 'cotacao', 'aprovada', 'transito'].includes(subpanelFilter) && c.status !== subpanelFilter) return false;
    if (!searchTerm) return true;
    const hay = [
      c.numero, c.item, c.placaLabel, c.categoriaPeca, c.servicoDesc,
      c.fornecedorNome, c.nfNumero, ...(c.cotacoes || []).map(q => q.fornecedorNome)
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  }).sort((a, b) => {
    const urgRank = { parado: 0, normal: 1, preventiva: 2 };
    const diffUrg = (urgRank[a.urgencia] ?? 1) - (urgRank[b.urgencia] ?? 1);
    if (diffUrg !== 0) return diffUrg;
    return new Date(b.solicitadaEm || 0).getTime() - new Date(a.solicitadaEm || 0).getTime();
  });

  const chartsHtml = renderComprasCharts();
  if (!list.length) {
    const msg = (subpanelFilter === 'todos' && !searchTerm)
      ? 'Tudo entregue na oficina! Nenhuma solicitação de compra em aberto no momento.'
      : 'Nenhuma solicitação de compra encontrada para este filtro.';
    return `${chartsHtml}<div class="empty-state">${msg}</div>`;
  }

  return `
    ${chartsHtml}
    <div class="subpanel-grid">
      ${list.map(c => renderCompraCardHtml(c)).join('')}
    </div>
  `;
}

function renderComprasOrdens() {
  const list = (state.compras || []).filter(c => {
    const isAtiva = !['entregue', 'cancelada'].includes(c.status);
    if (subpanelFilter === 'ativas' && !isAtiva) return false;
    if (subpanelFilter === 'entregue' && c.status !== 'entregue') return false;
    if (subpanelFilter === 'cancelada' && c.status !== 'cancelada') return false;
    if (!searchTerm) return true;
    const hay = [
      c.numero, c.item, c.placaLabel, c.categoriaPeca, c.fornecedorNome, c.nfNumero, c.obs
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) {
    return '<div class="empty-state">Nenhuma ordem ou cotação encontrada com os filtros atuais.</div>';
  }

  return `
    <div class="subpanel-grid">
      ${list.map(c => renderCompraCardHtml(c)).join('')}
    </div>
  `;
}

function renderComprasFornecedores() {
  const list = (state.fornecedores || []).filter(f => {
    if (!searchTerm) return true;
    const hay = [f.nome, f.cnpj, f.contato, f.telefone, f.categoria, f.obs].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!list.length) {
    return '<div class="empty-state">Nenhum fornecedor cadastrado. Clique em "+ Cadastrar Fornecedor" para adicionar.</div>';
  }

  return `
    <div class="subpanel-grid">
      ${list.map(f => {
        const orders = (state.compras || []).filter(c => c.fornecedorId === f.id && c.status !== 'cancelada');
        const activeOrders = orders.filter(c => c.status !== 'entregue').length;
        const totalSpent = orders.reduce((acc, c) => acc + (c.valorAprovado || getCompraEstimatedValue(c)), 0);

        const menuHtml = renderCardMenu([
          { label: 'Editar Fornecedor', iconName: 'edit', onClick: `openModal('editar_fornecedor', '${f.id}')` },
          { divider: true },
          { label: 'Excluir Fornecedor', iconName: 'trash', danger: true, onClick: `deleteFornecedor('${f.id}')` }
        ]);

        return `
          <article class="resource-card">
            <div>
              <div class="resource-header">
                <div class="resource-title-group">
                  <div class="resource-name">${escapeHtml(f.nome)}</div>
                </div>
                <div class="card-header-right">
                  <span class="badge ${activeOrders > 0 ? 'badge-teal' : 'badge-gray'}">${activeOrders} ativa${activeOrders === 1 ? '' : 's'}</span>
                  ${menuHtml}
                </div>
              </div>
              <div class="resource-meta">${escapeHtml(f.categoria)}${f.cnpj ? ` • ${escapeHtml(f.cnpj)}` : ''}</div>

              <div class="gr-sheet-grid" style="margin-top:8px;">
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Contato</span>
                  <span class="gr-sheet-val">${escapeHtml(f.contato || 'Não informado')}</span>
                </div>
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Telefone</span>
                  <span class="gr-sheet-val">${escapeHtml(f.telefone || '—')}</span>
                </div>
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Prazo Médio</span>
                  <span class="gr-sheet-val ok">${f.prazoPadraoDias} dia(s)</span>
                </div>
                <div class="gr-sheet-cell">
                  <span class="gr-sheet-lbl">Volume Comprado</span>
                  <span class="gr-sheet-val">${escapeHtml(formatCurrencyBRL(totalSpent))}</span>
                </div>
              </div>
            </div>
            ${f.obs ? `<div class="info-row-muted">${escapeHtml(f.obs)}</div>` : ''}
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderComprasHistorico() {
  const logs = (state.comprasHistorico || []).filter(l => {
    if (subpanelFilter !== 'todos' && l.tipo !== subpanelFilter) return false;
    if (!searchTerm) return true;
    const hay = [l.numero, l.acao, l.alvo, l.fornecedor, l.resumo, l.usuario].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });

  if (!logs.length) {
    return '<div class="empty-state">Nenhum registro no histórico de compras ainda.</div>';
  }

  return `
    <div class="admin-shell">
      <div class="data-table-card">
        <div class="data-table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Data / Hora</th>
                <th>OC / Pedido</th>
                <th>Ação</th>
                <th>Veículo / Destino</th>
                <th>Fornecedor</th>
                <th>Valor</th>
                <th>Resumo</th>
                <th>Responsável</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map(l => {
                const stBadge = l.tipo === 'entrega'
                  ? 'badge-green'
                  : (l.tipo === 'aprovacao' ? 'badge-purple' : (l.tipo === 'cancelamento' ? 'badge-red' : 'badge-amber'));
                return `
                  <tr>
                    <td style="color:var(--text-muted); white-space:nowrap;">${escapeHtml(l.data)}</td>
                    <td><strong>${escapeHtml(l.numero || '—')}</strong></td>
                    <td><span class="badge ${stBadge}">${escapeHtml(l.acao)}</span></td>
                    <td>${escapeHtml(l.alvo || '—')}</td>
                    <td>${escapeHtml(l.fornecedor || '—')}</td>
                    <td><strong>${l.valor ? escapeHtml(formatCurrencyBRL(l.valor)) : '—'}</strong></td>
                    <td style="max-width:260px;">${escapeHtml(l.resumo || '')}</td>
                    <td>@${escapeHtml(l.usuario || 'compras')}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderComprasCotacoesModalContent(cmpId) {
  const c = getCompraById(cmpId);
  if (!c) { closeModal(); return; }

  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const footerEl = document.getElementById('modal-footer');
  document.querySelector('#modal-backdrop .modal-card')?.classList.add('modal-wide');

  const st = getComprasStageInfo(c.status);
  const forns = state.fornecedores || [];

  titleEl.textContent = `Cotações — ${c.numero}`;
  bodyEl.innerHTML = `
    <div class="admin-subbox" style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
      <div>
        <div style="font-weight:700; color:var(--text-main);">${escapeHtml(c.item)} (${c.quantidade} ${escapeHtml(c.unidade)})</div>
        <div style="font-size:12px; color:#64748b;">${escapeHtml(c.placaLabel)}${c.servicoDesc ? ` • Serviço: ${escapeHtml(c.servicoDesc)}` : ''}</div>
      </div>
      <span class="badge ${st.badgeClass}">${escapeHtml(st.label)}</span>
    </div>

    <div class="admin-subbox" style="display:flex; flex-direction:column; gap:8px;">
      <div style="font-weight:700; font-size:12.5px; color:var(--text-main);">Adicionar Nova Cotação</div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cot-forn">Fornecedor *</label>
          <select class="form-select" id="f-cot-forn">
            <option value="">— Selecionar ou informar abaixo —</option>
            ${forns.map(f => `<option value="${f.id}">${escapeHtml(f.nome)} (${f.prazoPadraoDias}d)</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cot-forn-custom">Ou nome livre do fornecedor</label>
          <input class="form-input" id="f-cot-forn-custom" placeholder="Ex: Oficina / Autopeças Central" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cot-val">Valor Unitário (R$) *</label>
          <input class="form-input" type="number" step="0.01" min="0" id="f-cot-val" placeholder="Ex: 450.00" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cot-frete">Frete (R$) / Prazo (dias)</label>
          <div style="display:flex; gap:6px;">
            <input class="form-input" type="number" step="0.01" min="0" id="f-cot-frete" value="0" placeholder="Frete" />
            <input class="form-input" type="number" min="0" id="f-cot-prazo" value="2" placeholder="Dias" style="width:90px;" />
          </div>
        </div>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <input class="form-input" id="f-cot-obs" placeholder="Observação (ex: pronta entrega, peça original...)" />
        <button type="button" class="btn btn-sm btn-primary" style="white-space:nowrap;" onclick="addCotacaoCompra('${c.id}')">+ Lançar Cotação</button>
      </div>
    </div>

    <div class="svc-checklist">
      ${!(c.cotacoes || []).length
        ? '<div class="empty-state" style="padding:16px;">Nenhuma cotação lançada ainda. Adicione 1 ou mais orçamentos acima.</div>'
        : c.cotacoes.map(q => {
          const totalQ = getCotacaoTotal(q, c.quantidade);
          return `
            <div class="svc-item ${q.escolhida ? 'approved' : ''}">
              <div class="svc-item-left">
                <button type="button" class="svc-check-btn" onclick="selectCotacaoVencedora('${c.id}', '${q.id}')" title="Selecionar fornecedor vencedor">✓</button>
                <div style="min-width:0;">
                  <div class="svc-item-text">${escapeHtml(q.fornecedorNome)} — <strong>${escapeHtml(formatCurrencyBRL(totalQ))}</strong></div>
                  <div class="svc-item-meta">Unit.: ${escapeHtml(formatCurrencyBRL(q.valorUnit))} × ${c.quantidade} + Frete ${escapeHtml(formatCurrencyBRL(q.frete))} • Prazo: ${q.prazoDias}d${q.obs ? ` • ${escapeHtml(q.obs)}` : ''}</div>
                </div>
              </div>
              <div class="svc-item-right">
                <button type="button" class="btn btn-sm ${q.escolhida ? 'btn-green' : 'btn-outline'}" onclick="selectCotacaoVencedora('${c.id}', '${q.id}')">
                  ${q.escolhida ? 'Escolhida ✓' : 'Escolher'}
                </button>
                <button type="button" class="btn-remove-sm" onclick="removeCotacaoCompra('${c.id}', '${q.id}')" title="Remover cotação">✕</button>
              </div>
            </div>
          `;
        }).join('')}
    </div>
  `;

  footerEl.innerHTML = `
    <button type="button" class="btn btn-outline" onclick="closeModal()">Fechar</button>
    ${['solicitada', 'cotacao'].includes(c.status) ? `
      <button type="button" class="btn btn-green" onclick="openModal('compras_aprovar', '${c.id}')">✓ Aprovar / Emitir OC</button>
    ` : ''}
  `;
}

function addCotacaoCompra(cmpId) {
  if (!requireSectorAccess('compras', 'lançar cotações de compra')) return;
  const c = getCompraById(cmpId);
  if (!c) return;
  const fornId = document.getElementById('f-cot-forn')?.value || '';
  const customNome = (document.getElementById('f-cot-forn-custom')?.value || '').trim();
  const f = fornId ? getFornecedorById(fornId) : null;
  const fornecedorNome = f ? f.nome : customNome;
  const valorUnit = Number(document.getElementById('f-cot-val')?.value || 0);
  const frete = Number(document.getElementById('f-cot-frete')?.value || 0);
  const prazoDias = Math.max(0, Number(document.getElementById('f-cot-prazo')?.value ?? 2));
  const obs = (document.getElementById('f-cot-obs')?.value || '').trim();

  if (!fornecedorNome || valorUnit <= 0) {
    alert('Informe o fornecedor e um valor unitário maior que zero.');
    return;
  }

  if (!Array.isArray(c.cotacoes)) c.cotacoes = [];
  const isFirst = c.cotacoes.length === 0;
  c.cotacoes.push({
    id: genId('cot'),
    fornecedorId: f ? f.id : '',
    fornecedorNome,
    valorUnit,
    frete,
    prazoDias,
    obs,
    escolhida: isFirst
  });

  if (isFirst || !c.fornecedorNome) {
    c.fornecedorId = f ? f.id : '';
    c.fornecedorNome = fornecedorNome;
    c.valorAprovado = getCotacaoTotal(c.cotacoes[c.cotacoes.length - 1], c.quantidade);
    if (!c.previsaoEntrega) c.previsaoEntrega = ymdFromNow(prazoDias);
  }
  if (c.status === 'solicitada') c.status = 'cotacao';

  recordComprasHistorico({
    tipo: 'solicitacao',
    acao: 'Cotação Lançada',
    numero: c.numero,
    alvo: c.placaLabel,
    valor: getCotacaoTotal({ valorUnit, frete }, c.quantidade),
    fornecedor: fornecedorNome,
    resumo: `${c.item} • Prazo ${prazoDias}d`
  });

  saveState();
  renderAll();
  renderComprasCotacoesModalContent(cmpId);
  showToast(`Cotação de ${fornecedorNome} adicionada em ${c.numero}!`);
}

function selectCotacaoVencedora(cmpId, cotId) {
  if (!requireSectorAccess('compras', 'selecionar fornecedor vencedor')) return;
  const c = getCompraById(cmpId);
  if (!c) return;
  let picked = null;
  (c.cotacoes || []).forEach(q => {
    q.escolhida = q.id === cotId;
    if (q.escolhida) picked = q;
  });
  if (picked) {
    c.fornecedorId = picked.fornecedorId || '';
    c.fornecedorNome = picked.fornecedorNome;
    c.valorAprovado = getCotacaoTotal(picked, c.quantidade);
    c.previsaoEntrega = ymdFromNow(picked.prazoDias || 2);
    if (c.status === 'solicitada') c.status = 'cotacao';
  }
  saveState();
  renderAll();
  renderComprasCotacoesModalContent(cmpId);
  if (picked) showToast(`Fornecedor ${picked.fornecedorNome} selecionado como vencedor.`);
}

function removeCotacaoCompra(cmpId, cotId) {
  if (!requireSectorAccess('compras', 'remover cotação')) return;
  const c = getCompraById(cmpId);
  if (!c) return;
  c.cotacoes = (c.cotacoes || []).filter(q => q.id !== cotId);
  if (!c.cotacoes.length && c.status === 'cotacao') c.status = 'solicitada';
  saveState();
  renderAll();
  renderComprasCotacoesModalContent(cmpId);
  showToast('Cotação removida.');
}

function cancelarPedidoCompra(cmpId) {
  if (!requireSectorAccess('compras', 'cancelar solicitação de compra')) return;
  const c = getCompraById(cmpId);
  if (!c) return;
  if (!confirm(`Deseja cancelar a solicitação ${c.numero} (${c.item})?`)) return;
  c.status = 'cancelada';
  recordComprasHistorico({
    tipo: 'cancelamento',
    acao: 'Solicitação Cancelada',
    numero: c.numero,
    alvo: c.placaLabel,
    valor: c.valorAprovado || 0,
    fornecedor: c.fornecedorNome,
    resumo: `Cancelada por @${getCurrentUser() || 'compras'}: ${c.item}`
  });
  saveState();
  renderAll();
  showToast(`Pedido ${c.numero} cancelado.`);
}

function deleteFornecedor(fornId) {
  if (!requireSectorAccess('compras', 'excluir fornecedor')) return;
  const f = getFornecedorById(fornId);
  if (!f) return;
  if (!confirm(`Excluir o fornecedor "${f.nome}" do cadastro?`)) return;
  state.fornecedores = (state.fornecedores || []).filter(x => x.id !== fornId);
  saveState();
  renderAll();
  showToast(`Fornecedor ${f.nome} removido.`);
}

function csvCell(val) {
  const s = String(val === null || val === undefined ? '' : val).replace(/"/g, '""');
  return `"${s}"`;
}

function exportCsvReport(reportType) {
  let headers = [];
  let rows = [];
  let filename = 'relatorio.csv';

  if (reportType === 'historico_frota') {
    headers = ['Data', 'Tipo', 'Acao', 'Veiculo', 'Motorista', 'Carga', 'Destino_Local', 'Usuario', 'Observacoes'];
    rows = (state.historico || []).map(h => [
      h.data, h.tipo, h.acao || h.tipo, h.veiculo || '', h.motorista || '',
      h.carga || '', h.localDescarga || h.destino || '', h.usuario || '', h.obs || ''
    ]);
    filename = 'historico_frota.csv';
  } else if (reportType === 'historico_manutencao') {
    headers = ['Veiculo', 'Situacao', 'Solicitacao', 'Entrada_Oficina', 'Saida', 'Prazo', 'Tipo', 'Motivo', 'Servicos_Aprovados', 'Obs_Conclusao'];
    rows = getAllMaintenanceRecords().map(r => {
      const s = getServicesSummary(r.servicos);
      return [
        r.veiculoLabel, r.estado, r.solicitadaEm ? formatDateTimeBR(r.solicitadaEm) : 'Direta',
        r.entradaEm ? formatDateTimeBR(r.entradaEm) : '', r.saidaEm ? formatDateTimeBR(r.saidaEm) : '',
        r.prazoConclusao || '', r.tipoManutencao || '', r.motivo || '',
        `${s.aprovados}/${s.total}`, r.obsConclusao || ''
      ];
    });
    filename = 'historico_manutencao.csv';
  } else if (reportType === 'historico_gr') {
    headers = ['Data', 'Tipo', 'Alvo', 'Acao', 'Status', 'Resumo', 'Usuario'];
    rows = (state.grHistorico || []).map(l => [
      l.data, l.tipo, l.alvo, l.acao, l.status, l.resumo || '', l.usuario || ''
    ]);
    filename = 'historico_gr.csv';
  } else if (reportType === 'historico_compras') {
    headers = ['Data', 'Numero_OC', 'Acao', 'Veiculo_Destino', 'Fornecedor', 'Valor_BRL', 'Resumo', 'Usuario'];
    rows = (state.comprasHistorico || []).map(l => [
      l.data, l.numero, l.acao, l.alvo, l.fornecedor || '', Number(l.valor || 0).toFixed(2).replace('.', ','), l.resumo || '', l.usuario || ''
    ]);
    filename = 'historico_compras.csv';
  } else if (reportType === 'solicitacoes_especiais') {
    headers = ['Numero', 'Data_Solicitacao', 'Motorista', 'Ausencia_Origem', 'Urgencia', 'Veiculo', 'Motivo', 'Solicitante', 'Status', 'Decidido_Por', 'Data_Decisao', 'Obs_Gestao'];
    rows = (state.solicitacoesEspeciais || []).map(se => [
      se.numero, se.solicitadoEm ? formatDateTimeBR(se.solicitadoEm) : '', se.motoristaNome || '',
      se.statusOrigem === 'ferias' ? 'Férias' : 'Folga', se.urgencia || '', se.veiculoLabel || '',
      se.motivo || '', se.solicitadoPor || '', se.status || '', se.decididoPor || '',
      se.decididoEm ? formatDateTimeBR(se.decididoEm) : '', se.decisaoObs || ''
    ]);
    filename = 'solicitacoes_especiais.csv';
  } else if (reportType === 'telemetria_gps') {
    headers = ['Placa', 'Tipo_Veiculo', 'Tipo_Bau', 'Status', 'ID_Rastreador', 'Latitude', 'Longitude', 'Velocidade_KmH', 'Ignicao', 'Temperatura_C', 'Localizacao_Atual', 'Fonte', 'Atualizado_Em'];
    rows = getTrackedFleetUnits().map(u => {
      const t = u.telemetria;
      return [
        u.placa, u.categoria, u.tipoBau || '', u.statusLabel, u.idRastreador || '',
        Number(t.lat).toFixed(5), Number(t.lng).toFixed(5), Math.round(t.velocidadeKmh || 0),
        t.ignicao ? 'Ligada' : 'Desligada', t.temperaturaC ?? '', t.enderecoAprox || u.localAtual || '',
        t.fonte || 'simulador', t.atualizadoEm ? formatDateTimeBR(t.atualizadoEm) : ''
      ];
    });
    filename = 'telemetria_gps_frota.csv';
  }

  if (!rows.length) {
    showToast('Não há registros para exportar neste relatório.');
    return;
  }

  const csvContent = '\uFEFF' + [headers.map(csvCell).join(';'), ...rows.map(r => r.map(csvCell).join(';'))].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`Arquivo ${filename} exportado!`);
}

function printOrderSheet(docType, ref) {
  const sheet = document.getElementById('print-sheet');
  if (!sheet) return;
  const emp = getCurrentEmpresa();
  const empNome = emp ? `${emp.nome}${emp.cnpj ? ' • CNPJ ' + emp.cnpj : ''}` : 'FrotaControl';
  const nowStr = formatNow();
  let html = '';

  if (docType === 'os') {
    const { kind, id } = parseUnitRef(ref);
    const unit = getFleetUnit(kind, id);
    if (!unit) return;
    const label = getUnitLabel(unit, kind);
    const wf = unit.manutencaoAtiva || unit.solicitacaoManutencao || (unit.historicoManutencao || [])[0];
    const svcs = normalizeMaintenanceServices(wf?.servicos);
    const parts = (state.compras || []).filter(c => c.kind === kind && c.unitId === id && c.status !== 'cancelada');

    html = `
      <div class="print-header">
        <div>
          <div class="print-company">${escapeHtml(empNome)}</div>
          <div class="print-doc-title">ORDEM DE SERVIÇO — MANUTENÇÃO DE FROTA</div>
        </div>
        <div class="print-meta">Emitido em: ${escapeHtml(nowStr)}<br/>Responsável: @${escapeHtml(getCurrentUser() || 'admin')}</div>
      </div>
      <div class="print-grid">
        <div><div class="print-field-label">Veículo</div><div class="print-field-val">${escapeHtml(label)}</div></div>
        <div><div class="print-field-label">Situação</div><div class="print-field-val">${unit.manutencaoAtiva ? 'Na Oficina (Em Manutenção)' : (unit.solicitacaoManutencao ? 'Solicitação Aberta' : 'Histórico / Operação')}</div></div>
        <div><div class="print-field-label">Tipo / Motivo</div><div class="print-field-val">${escapeHtml((wf?.tipoManutencao || 'Corretiva') + ' — ' + (wf?.motivo || unit.obs || 'Manutenção preventiva/corretiva'))}</div></div>
        <div><div class="print-field-label">Prazo Previsto / Entrada</div><div class="print-field-val">${wf?.prazoConclusao ? formatDateBR(wf.prazoConclusao) : 'Sem prazo'} • ${wf?.entradaEm ? formatDateTimeBR(wf.entradaEm) : (wf?.dataSolicitacaoEm ? 'Solic. ' + formatDateTimeBR(wf.dataSolicitacaoEm) : '—')}</div></div>
      </div>
      <div class="print-section-title">Serviços Previstos / Executados (${svcs.length})</div>
      <table class="print-table">
        <thead><tr><th>#</th><th>Descrição do Serviço</th><th>Status</th></tr></thead>
        <tbody>
          ${svcs.length ? svcs.map((s, idx) => `<tr><td>${idx + 1}</td><td>${escapeHtml(s.descricao)}</td><td>${s.aprovado ? 'Aprovado / Concluído' : 'Pendente'}</td></tr>`).join('') : '<tr><td colspan="3">Nenhum serviço discriminado.</td></tr>'}
        </tbody>
      </table>
      ${parts.length ? `
        <div class="print-section-title">Peças / Requisições de Compra Vinculadas (${parts.length})</div>
        <table class="print-table">
          <thead><tr><th>OC</th><th>Peça / Item</th><th>Fornecedor</th><th>Status</th></tr></thead>
          <tbody>
            ${parts.map(c => `<tr><td>${escapeHtml(c.numero)}</td><td>${escapeHtml(c.item)} (${c.quantidade} ${escapeHtml(c.unidade)})</td><td>${escapeHtml(c.fornecedorNome || 'Em cotação')}</td><td>${escapeHtml(getComprasStageInfo(c.status).label)}</td></tr>`).join('')}
          </tbody>
        </table>
      ` : ''}
      <div class="print-signs">
        <div class="print-sign-line">Responsável Oficina / Mecânico</div>
        <div class="print-sign-line">Coordenação de Frota / Programação</div>
      </div>
    `;
  } else if (docType === 'oc') {
    const c = getCompraById(ref);
    if (!c) return;
    const estVal = getCompraEstimatedValue(c);
    html = `
      <div class="print-header">
        <div>
          <div class="print-company">${escapeHtml(empNome)}</div>
          <div class="print-doc-title">ORDEM DE COMPRA / SUPRIMENTOS — ${escapeHtml(c.numero)}</div>
        </div>
        <div class="print-meta">Emitido em: ${escapeHtml(nowStr)}<br/>Solicitante: @${escapeHtml(c.solicitadoPor || 'manutencao')}</div>
      </div>
      <div class="print-grid">
        <div><div class="print-field-label">Veículo / Destino</div><div class="print-field-val">${escapeHtml(c.placaLabel)}</div></div>
        <div><div class="print-field-label">Status / Urgência</div><div class="print-field-val">${escapeHtml(getComprasStageInfo(c.status).label)} • ${escapeHtml(getComprasUrgencyInfo(c.urgencia).label)}</div></div>
        <div><div class="print-field-label">Item / Peça Solicitada</div><div class="print-field-val">${escapeHtml(c.item)} (${c.quantidade} ${escapeHtml(c.unidade)})</div></div>
        <div><div class="print-field-label">Fornecedor &amp; Valor Aprovado</div><div class="print-field-val">${escapeHtml(c.fornecedorNome || 'Em definição')} • ${estVal ? escapeHtml(formatCurrencyBRL(estVal)) : 'A cotar'}</div></div>
        <div><div class="print-field-label">Previsão de Entrega</div><div class="print-field-val">${c.previsaoEntrega ? formatDateBR(c.previsaoEntrega) : 'Não definida'}</div></div>
        <div><div class="print-field-label">Nota Fiscal / Recebimento</div><div class="print-field-val">${escapeHtml(c.nfNumero || '—')}${c.recebidoPor ? ` • Rec.: @${escapeHtml(c.recebidoPor)}` : ''}</div></div>
      </div>
      <div class="print-section-title">Cotações Comparativas</div>
      <table class="print-table">
        <thead><tr><th>Fornecedor</th><th>Valor Unit.</th><th>Frete</th><th>Prazo</th><th>Total</th><th>Seleção</th></tr></thead>
        <tbody>
          ${(c.cotacoes || []).length ? c.cotacoes.map(q => `
            <tr>
              <td>${escapeHtml(q.fornecedorNome)}</td>
              <td>${escapeHtml(formatCurrencyBRL(q.valorUnit))}</td>
              <td>${escapeHtml(formatCurrencyBRL(q.frete))}</td>
              <td>${q.prazoDias}d</td>
              <td><strong>${escapeHtml(formatCurrencyBRL(getCotacaoTotal(q, c.quantidade)))}</strong></td>
              <td>${q.escolhida ? 'VENCEDORA' : '—'}</td>
            </tr>
          `).join('') : '<tr><td colspan="6">Nenhuma cotação registrada.</td></tr>'}
        </tbody>
      </table>
      <div class="print-signs">
        <div class="print-sign-line">Comprador / Suprimentos</div>
        <div class="print-sign-line">Aprovação / Recebimento Oficina</div>
      </div>
    `;
  } else if (docType === 'gr_veiculo') {
    const { kind, id } = parseUnitRef(ref);
    const unit = getFleetUnit(kind, id);
    if (!unit) return;
    const r = getVehicleGrReadiness(unit, kind);
    const items = r.chkSummary.list || [];
    html = `
      <div class="print-header">
        <div>
          <div class="print-company">${escapeHtml(empNome)}</div>
          <div class="print-doc-title">FICHA &amp; CHECKLIST GR — ${escapeHtml(getUnitLabel(unit, kind))}</div>
        </div>
        <div class="print-meta">Emitido em: ${escapeHtml(nowStr)}<br/>Parecer: <strong>${escapeHtml(r.label)}</strong></div>
      </div>
      <div class="print-grid">
        <div><div class="print-field-label">Rastreador / Sinal</div><div class="print-field-val">${escapeHtml(r.gr.rastreadorPrincipal || '—')} (${escapeHtml(getGrSignalBadgeInfo(r.gr.sinalStatus).label)})</div></div>
        <div><div class="print-field-label">Validade Checklist / ANTT</div><div class="print-field-val">${escapeHtml(r.chkDate.text)} • ${escapeHtml(r.gr.antt || r.anttDate.text)}</div></div>
        <div><div class="print-field-label">Tecnologias Embarcadas</div><div class="print-field-val">${escapeHtml((r.gr.tecnologias || []).join(', ') || 'Nenhuma')}</div></div>
        <div><div class="print-field-label">Última Inspeção</div><div class="print-field-val">${r.gr.ultimoChecklistEm ? `${formatDateTimeBR(r.gr.ultimoChecklistEm)} (@${escapeHtml(r.gr.ultimoChecklistPor || 'gr')})` : '—'}</div></div>
      </div>
      <div class="print-section-title">Checklist de Risco (${r.chkSummary.okCount}/${r.chkSummary.total} OK)</div>
      <table class="print-table">
        <thead><tr><th>#</th><th>Item Verificado</th><th>Situação</th></tr></thead>
        <tbody>
          ${items.length ? items.map((it, idx) => `<tr><td>${idx + 1}</td><td>${escapeHtml(it.item)}</td><td>${it.ok ? 'OK / Conferido' : 'Pendente'}</td></tr>`).join('') : '<tr><td colspan="3">Checklist não aplicado.</td></tr>'}
        </tbody>
      </table>
      <div class="print-signs">
        <div class="print-sign-line">Analista de Gerenciamento de Risco</div>
        <div class="print-sign-line">Motorista / Vistoriador</div>
      </div>
    `;
  } else if (docType === 'gr_motorista') {
    const m = getMotoristaById(ref);
    if (!m) return;
    const r = getDriverGrReadiness(m);
    html = `
      <div class="print-header">
        <div>
          <div class="print-company">${escapeHtml(empNome)}</div>
          <div class="print-doc-title">FICHA GR MOTORISTA — ${escapeHtml(m.nome)}</div>
        </div>
        <div class="print-meta">Emitido em: ${escapeHtml(nowStr)}<br/>Parecer: <strong>${escapeHtml(r.label)}</strong></div>
      </div>
      <div class="print-grid">
        <div><div class="print-field-label">Motorista / CNH</div><div class="print-field-val">${escapeHtml(m.nome)} • CNH ${escapeHtml(m.cnh)}</div></div>
        <div><div class="print-field-label">CPF / Gerenciadora</div><div class="print-field-val">${escapeHtml(r.gr.cpf || '—')} • ${escapeHtml(r.gr.gerenciadora)} (${escapeHtml(r.gr.protocolo || 's/ prot.')})</div></div>
        <div><div class="print-field-label">Pesquisa GR / Val. CNH</div><div class="print-field-val">${escapeHtml(r.pesq.text)} • CNH: ${escapeHtml(r.cnh.text)}</div></div>
        <div><div class="print-field-label">Toxicológico / Cursos</div><div class="print-field-val">${escapeHtml(r.tox.text)} • MOPP: ${r.gr.mopp ? 'Sim' : 'Não'} • Blindado: ${r.gr.cursoBlindado ? 'Sim' : 'Não'}</div></div>
      </div>
      <div class="print-signs">
        <div class="print-sign-line">Gerenciamento de Risco</div>
        <div class="print-sign-line">Motorista (${escapeHtml(m.nome)})</div>
      </div>
    `;
  }

  if (!html) return;
  sheet.innerHTML = html;
  setTimeout(() => window.print(), 60);
}

// =========================================================
// MÓDULO MAPA & RASTREAMENTO AO VIVO + CONECTOR API
// =========================================================

const TRACKER_HUBS = [
  { keys: ['porto alegre', '- rs', '/rs', 'poa'], name: 'Porto Alegre — RS', lat: -30.0346, lng: -51.2177 },
  { keys: ['porto de santos', 'santos'], name: 'Porto de Santos — SP', lat: -23.9608, lng: -46.3336 },
  { keys: ['lapa', 'zona oeste'], name: 'CD Lapa — São Paulo/SP', lat: -23.5222, lng: -46.7014 },
  { keys: ['guarulhos', 'cumbica'], name: 'Filial Guarulhos/SP', lat: -23.4543, lng: -46.5333 },
  { keys: ['pinheiros', 'zona sul'], name: 'Pinheiros / Zona Sul — SP', lat: -23.5672, lng: -46.7024 },
  { keys: ['osasco'], name: 'Osasco — SP', lat: -23.5325, lng: -46.7917 },
  { keys: ['hospitalar', 'vacin', 'farmac'], name: 'Rede Hospitalar — Centro/SP', lat: -23.5561, lng: -46.6621 },
  { keys: ['campinas'], name: 'CD Campinas — SP', lat: -22.9056, lng: -47.0608 },
  { keys: ['jundiaí', 'jundiai'], name: 'Jundiaí — SP', lat: -23.1857, lng: -46.8978 },
  { keys: ['sorocaba'], name: 'Sorocaba — SP', lat: -23.5015, lng: -47.4581 },
  { keys: ['ribeirão', 'ribeirao'], name: 'Ribeirão Preto — SP', lat: -21.1767, lng: -47.8208 },
  { keys: ['betim'], name: 'Filial Betim — MG', lat: -19.9678, lng: -44.1983 },
  { keys: ['belo horizonte', '- bh', '/bh'], name: 'Belo Horizonte — MG', lat: -19.9167, lng: -43.9345 },
  { keys: ['rio de janeiro', '- rj', '/rj'], name: 'Rio de Janeiro — RJ', lat: -22.9068, lng: -43.1729 },
  { keys: ['vitória', 'vitoria', '- es', '/es'], name: 'Vitória — ES', lat: -20.3155, lng: -40.3128 },
  { keys: ['curitiba', '- pr', '/pr'], name: 'CD Curitiba — PR', lat: -25.4284, lng: -49.2733 },
  { keys: ['joinville', '- sc', '/sc'], name: 'Joinville — SC', lat: -26.3044, lng: -48.8487 },
  { keys: ['câmara', 'camara', 'oficina', 'pátio', 'patio', 'doca', 'central'], name: 'Pátio Central — São Paulo/SP', lat: -23.5165, lng: -46.5924 }
];

const MAP_VECTOR_BOUNDS = { latMin: -31.2, latMax: -18.5, lngMin: -53.2, lngMax: -39.4 };
let mapaViewState = { zoom: 1, panX: 0, panY: 0, selectedKey: null };
let __leafletMap = null;
let __leafletLayerGroup = null;
let __leafletLoading = false;
let __leafletFailed = false;
let __gmapsMap = null;
let __gmapsOverlays = [];
let __gmapsPolylines = [];
let __gmapsTrafficLayer = null;
let __gmapsLoading = false;
let __gmapsFailed = false;
let __gmapsAuthFailed = false;
let __gmapsLoadedKey = '';
let __telemetryTimerId = null;

function getRastreamentoConfig() {
  if (!state.rastreamentoConfig) state.rastreamentoConfig = buildDefaultRastreamentoConfig();
  return state.rastreamentoConfig;
}

function hashPlateJitter(seedStr) {
  let h = 0;
  const s = String(seedStr || '');
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h) + s.charCodeAt(i);
    h |= 0;
  }
  const latJ = (((h & 0xff) / 255) - 0.5) * 0.14;
  const lngJ = ((((h >> 8) & 0xff) / 255) - 0.5) * 0.14;
  return { latJ, lngJ };
}

function resolvePlaceCoords(text, seedId = '') {
  const hay = String(text || '').toLowerCase();
  const hit = TRACKER_HUBS.find(h => h.keys.some(k => hay.includes(k))) || TRACKER_HUBS[TRACKER_HUBS.length - 1];
  const j = seedId ? hashPlateJitter(seedId) : { latJ: 0, lngJ: 0 };
  return { name: hit.name, lat: hit.lat + j.latJ, lng: hit.lng + j.lngJ, baseLat: hit.lat, baseLng: hit.lng };
}

function computeBearingDeg(lat1, lng1, lat2, lng2) {
  const dLng = lng2 - lng1;
  const dLat = lat2 - lat1;
  if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return 0;
  const ang = Math.atan2(dLng, dLat) * (180 / Math.PI);
  return (ang + 360) % 360;
}

function getTempRangeForUnit(unit) {
  if (unit?.tipoBau !== 'Baú Frigorífico') return null;
  const sub = String(unit.subtipo || unit.carga?.identificacao || '').toLowerCase();
  if (sub.includes('-22') || sub.includes('congel')) return -21.8;
  if (sub.includes('-18') || sub.includes('-15')) return -18.2;
  if (sub.includes('vacin') || sub.includes('+4')) return 3.6;
  return 2.2;
}

function getHighwayLabelBetween(originText, destText, progress) {
  const d = String(destText || '').toLowerCase();
  const pct = Math.round(progress * 100);
  if (d.includes('porto alegre') || d.includes('curitiba') || d.includes('joinville')) return `Rod. Régis Bittencourt / BR-101 (${pct}% → ${destText})`;
  if (d.includes('santos') || d.includes('porto de santos')) return `Sistema Anchieta-Imigrantes (${pct}% da rota → Santos)`;
  if (d.includes('campinas') || d.includes('jundiaí') || d.includes('sorocaba') || d.includes('ribeirão')) return `Rod. Anhanguera / Bandeirantes (${pct}% → ${destText})`;
  if (d.includes('belo horizonte') || d.includes('betim')) return `Rod. Fernão Dias BR-381 (${pct}% → ${destText})`;
  if (d.includes('rio de janeiro')) return `Rod. Pres. Dutra BR-116 (${pct}% → RJ)`;
  if (d.includes('pinheiros') || d.includes('osasco') || d.includes('hospital') || d.includes('sp')) return `Corredor Urbano SP (${pct}% → ${destText})`;
  return `Em rota rodoviária (${pct}% → ${destText || 'Destino'})`;
}

function ensureUnitTelemetry(unit, kind, forceRecalc = false) {
  if (!unit) return null;
  const isApiFresh = unit.telemetria && unit.telemetria.fonte === 'api' && !forceRecalc;
  if (unit.telemetria && !forceRecalc && isApiFresh) return unit.telemetria;

  const existing = unit.telemetria && typeof unit.telemetria === 'object' ? unit.telemetria : null;
  const isMoving = kind === 'veiculo' && unit.status === 'em_viagem';
  const linkedVehicle = kind === 'cavalo' ? getActiveVehicleForCavalo(unit.id) : null;
  const effectiveMoving = isMoving || Boolean(linkedVehicle && linkedVehicle.status === 'em_viagem');

  if (existing && existing.initialized && !forceRecalc) {
    return existing;
  }

  const resolvedOrigin = resolvePlaceCoords(unit.localAtual || 'São Paulo', unit.id);
  const keepExistingOrigin = Boolean(
    effectiveMoving &&
    existing &&
    typeof existing.originLat === 'number' &&
    typeof existing.originLng === 'number' &&
    (unit.localAtual === 'Em trânsito' || unit.localAtual === existing.enderecoAprox)
  );
  const originBaseLat = keepExistingOrigin ? existing.originLat : resolvedOrigin.baseLat;
  const originBaseLng = keepExistingOrigin ? existing.originLng : resolvedOrigin.baseLng;
  const originCoord = { ...resolvedOrigin, baseLat: originBaseLat, baseLng: originBaseLng };
  const destText = linkedVehicle?.carga?.destino || unit.carga?.destino || 'Campinas';
  const destCoord = resolvePlaceCoords(destText, '');

  let progress = existing?.rotaProgresso ?? (((Math.abs(hashPlateJitter(unit.placa).latJ) * 400) % 0.65) + 0.18);
  progress = Math.min(0.92, Math.max(0.08, progress));

  const lat = effectiveMoving
    ? originCoord.baseLat + (destCoord.baseLat - originCoord.baseLat) * progress
    : originCoord.lat;
  const lng = effectiveMoving
    ? originCoord.baseLng + (destCoord.baseLng - originCoord.baseLng) * progress
    : originCoord.lng;

  const rumoDeg = effectiveMoving
    ? computeBearingDeg(originCoord.baseLat, originCoord.baseLng, destCoord.baseLat, destCoord.baseLng)
    : 0;

  const enderecoAprox = effectiveMoving
    ? getHighwayLabelBetween(originCoord.name, destText, progress)
    : (kind === 'cavalo' && linkedVehicle
      ? `Acoplado em ${linkedVehicle.placa} (${linkedVehicle.localAtual || originCoord.name})`
      : (unit.localAtual || originCoord.name));

  const velocidadeKmh = effectiveMoving ? (unit.categoria === 'Fiorino' ? 68 : 78) : 0;
  const baseTemp = getTempRangeForUnit(unit);

  unit.telemetria = {
    initialized: true,
    lat,
    lng,
    originLat: originCoord.baseLat,
    originLng: originCoord.baseLng,
    destLat: destCoord.baseLat,
    destLng: destCoord.baseLng,
    rotaProgresso: progress,
    rumoDeg,
    velocidadeKmh,
    ignicao: effectiveMoving || unit.status === 'carregada',
    temperaturaC: baseTemp,
    enderecoAprox,
    fonte: existing?.fonte === 'api' ? 'api' : 'simulador',
    atualizadoEm: existing?.atualizadoEm || new Date().toISOString()
  };
  return unit.telemetria;
}

function getTrackedFleetUnits() {
  const list = [];
  const coupledCavaloIds = new Set();

  (state.veiculosCarga || []).forEach(v => {
    const inManut = v.status === 'vazia' && Boolean(v.manutencao);
    const grReady = getVehicleGrReadiness(v, 'veiculo');
    const cav = v.cavaloId ? getCavaloById(v.cavaloId) : null;
    if (cav) coupledCavaloIds.add(cav.id);
    const mot = v.motoristaId ? getMotoristaById(v.motoristaId) : null;
    const tel = ensureUnitTelemetry(v, 'veiculo');
    if (cav) {
      cav.telemetria = clone(tel);
    }

    let statusVisual = v.status;
    let statusLabel = getStatusLabel(v.status);
    let pinColor = '#059669';
    if (grReady.gr.sinalStatus === 'sem_sinal' || grReady.level === 'bloqueado') {
      statusVisual = 'alerta_sinal';
      statusLabel = grReady.gr.sinalStatus === 'sem_sinal' ? 'Sem Sinal GPS' : 'Bloqueio GR';
      pinColor = '#dc2626';
    } else if (inManut) {
      statusVisual = 'manutencao';
      statusLabel = 'Manutenção';
      pinColor = '#d97706';
    } else if (v.status === 'em_viagem') {
      pinColor = '#7c3aed';
    } else if (v.status === 'carregada') {
      pinColor = '#0284c7';
    }

    list.push({
      key: `veiculo:${v.id}`,
      kind: 'veiculo',
      id: v.id,
      unit: v,
      placa: v.placa,
      categoria: v.categoria,
      tipoBau: v.tipoBau || '',
      bitremPosicao: v.bitremPosicao || '',
      bitremParId: v.bitremParId || null,
      subtipo: v.subtipo || '',
      modelo: formatCarretaMeta(v),
      status: v.status,
      inMaintenance: inManut,
      statusVisual,
      statusLabel,
      pinColor,
      emMovimento: v.status === 'em_viagem' || (tel?.velocidadeKmh || 0) > 2,
      sinalStatus: grReady.gr.sinalStatus,
      idRastreador: grReady.gr.idRastreador || (cav ? normalizeVehicleGr(cav.gr, cav, 'cavalo').idRastreador : ''),
      rastreadorPrincipal: grReady.gr.rastreadorPrincipal || 'Sascar Satelital',
      cavaloPlaca: cav?.placa || '',
      motoristaNome: mot?.nome || '',
      carga: v.carga,
      localAtual: v.localAtual || '',
      telemetria: tel
    });
  });

  (state.cavalos || []).forEach(c => {
    if (coupledCavaloIds.has(c.id)) return;
    const eff = getEffectiveCavaloStatus(c);
    const inManut = c.status === 'manutencao';
    const grReady = getVehicleGrReadiness(c, 'cavalo');
    const mot = c.motoristaId ? getMotoristaById(c.motoristaId) : null;
    const tel = ensureUnitTelemetry(c, 'cavalo');

    let statusVisual = eff === 'manutencao' ? 'manutencao' : 'vazia';
    let statusLabel = inManut ? 'Manutenção' : (mot ? 'Cavalo Atrelado' : 'Cavalo Solo');
    let pinColor = inManut ? '#d97706' : '#059669';
    if (grReady.gr.sinalStatus === 'sem_sinal' || grReady.level === 'bloqueado') {
      statusVisual = 'alerta_sinal';
      statusLabel = 'Alerta GPS / GR';
      pinColor = '#dc2626';
    }

    list.push({
      key: `cavalo:${c.id}`,
      kind: 'cavalo',
      id: c.id,
      unit: c,
      placa: c.placa,
      categoria: 'Cavalo',
      tipoBau: c.especificacao || '',
      bitremPosicao: '',
      bitremParId: null,
      subtipo: c.modelo || '',
      modelo: `${c.modelo} (${c.especificacao || 'Convencional'})`,
      status: inManut ? 'manutencao' : 'vazia',
      inMaintenance: inManut,
      statusVisual,
      statusLabel,
      pinColor,
      emMovimento: (tel?.velocidadeKmh || 0) > 2,
      sinalStatus: grReady.gr.sinalStatus,
      idRastreador: grReady.gr.idRastreador || '',
      rastreadorPrincipal: grReady.gr.rastreadorPrincipal || 'Sascar Satelital',
      cavaloPlaca: c.placa,
      motoristaNome: mot?.nome || '',
      carga: null,
      localAtual: inManut ? 'Oficina Interna' : 'Pátio Central (Cavalo Solo)',
      telemetria: tel
    });
  });

  return list;
}

function getMapaTelemetryStats() {
  const units = getTrackedFleetUnits();
  return {
    total: units.length,
    emMovimento: units.filter(u => u.emMovimento).length,
    carregadas: units.filter(u => !u.emMovimento && u.status === 'carregada').length,
    vazias: units.filter(u => !u.emMovimento && !u.inMaintenance && u.status === 'vazia').length,
    manutencao: units.filter(u => u.inMaintenance).length,
    semSinal: units.filter(u => u.sinalStatus === 'sem_sinal' || u.sinalStatus === 'alerta').length,
    frigorificos: units.filter(u => u.tipoBau === 'Baú Frigorífico').length,
    apiCount: units.filter(u => u.telemetria?.fonte === 'api').length
  };
}

function getMapVehicleIconSvg(categoria, size = 26, extra = {}) {
  const isBitrem = Boolean(extra.bitremPosicao);
  if (categoria === 'Fiorino') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 28 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2 14V7.5A2.5 2.5 0 0 1 4.5 5H16l3.8 3.6H23a2.2 2.2 0 0 1 2 2.2V14"/>
      <path d="M16 5v9"/>
      <path d="M2 14h2.5m4.5 0h9.5m4.5 0H26"/>
      <circle cx="6.8" cy="14.5" r="2.3" fill="#ffffff"/>
      <circle cx="20.8" cy="14.5" r="2.3" fill="#ffffff"/>
      <path d="M18 8.5h3.2" stroke-width="1.5"/>
    </svg>`;
  }
  if (categoria === '3/4') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 30 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="15" height="10" rx="1.4"/>
      <path d="M17 7h5l3.5 3.8V14H17"/>
      <circle cx="7" cy="15" r="2.2" fill="#ffffff"/>
      <circle cx="22" cy="15" r="2.2" fill="#ffffff"/>
      <path d="M19.5 9.2h3" stroke-width="1.4"/>
    </svg>`;
  }
  if (categoria === 'Truck') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 34 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="1.5" y="3.5" width="19.5" height="10.5" rx="1.5"/>
      <path d="M21 6.5h6l4 4.2V14H21"/>
      <circle cx="6.2" cy="15.2" r="2.1" fill="#ffffff"/>
      <circle cx="11.2" cy="15.2" r="2.1" fill="#ffffff"/>
      <circle cx="26.5" cy="15.2" r="2.1" fill="#ffffff"/>
      <path d="M24 9h3.5" stroke-width="1.4"/>
    </svg>`;
  }
  if (categoria === 'Cavalo') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 28 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 13.5h8v-2H8V6a2 2 0 0 1 2-2h7.5l4.8 4.4V13.5H19"/>
      <circle cx="6.5" cy="15.2" r="2.2" fill="#ffffff"/>
      <circle cx="11.5" cy="15.2" r="2.2" fill="#ffffff"/>
      <circle cx="21" cy="15.2" r="2.2" fill="#ffffff"/>
      <path d="M16.5 6.8h3.3" stroke-width="1.5"/>
    </svg>`;
  }
  // Carreta / Bitrem
  return `<svg width="${size}" height="${size}" viewBox="0 0 38 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    ${isBitrem
      ? `<rect x="1" y="3.5" width="10" height="9.5" rx="1.2"/><rect x="12" y="3.5" width="12.5" height="9.5" rx="1.2"/>`
      : `<rect x="1.5" y="3.5" width="23" height="9.5" rx="1.4"/>`}
    <path d="M25.5 6h5.5l4 4.2V13.5H25.5"/>
    <path d="M24.5 13h2"/>
    <circle cx="5.5" cy="15.2" r="2" fill="#ffffff"/>
    <circle cx="10.2" cy="15.2" r="2" fill="#ffffff"/>
    <circle cx="18.5" cy="15.2" r="2" fill="#ffffff"/>
    <circle cx="31.5" cy="15.2" r="2" fill="#ffffff"/>
  </svg>`;
}

function stepTelemetrySimulation(forceManual = false) {
  const cfg = getRastreamentoConfig();
  if (!forceManual && !cfg.simuladorAtivo) return 0;

  let moved = 0;
  (state.veiculosCarga || []).forEach(v => {
    const t = ensureUnitTelemetry(v, 'veiculo', true);
    if (!t) return;
    if (t.fonte === 'api' && !forceManual) return;

    const isMoving = v.status === 'em_viagem';
    if (isMoving) {
      let nextP = (t.rotaProgresso || 0.2) + 0.065;
      if (nextP > 0.94) nextP = 0.10;
      const destText = v.carga?.destino || 'Campinas';
      const orig = { lat: t.originLat || -23.5165, lng: t.originLng || -46.5924 };
      const dest = { lat: t.destLat || -22.9056, lng: t.destLng || -47.0608 };
      const lat = orig.lat + (dest.lat - orig.lat) * nextP;
      const lng = orig.lng + (dest.lng - orig.lng) * nextP;
      const spd = v.categoria === 'Fiorino'
        ? Math.round(58 + ((nextP * 100) % 18))
        : Math.round(70 + ((nextP * 100) % 16));
      const addr = getHighwayLabelBetween('', destText, nextP);

      v.telemetria = {
        ...t,
        initialized: true,
        lat,
        lng,
        rotaProgresso: nextP,
        rumoDeg: computeBearingDeg(orig.lat, orig.lng, dest.lat, dest.lng),
        velocidadeKmh: spd,
        ignicao: true,
        enderecoAprox: addr,
        temperaturaC: getTempRangeForUnit(v) !== null ? Number((getTempRangeForUnit(v) + ((nextP - 0.5) * 0.8)).toFixed(1)) : null,
        fonte: 'simulador',
        atualizadoEm: new Date().toISOString()
      };
      if (cfg.sincronizarLocalAtual) {
        v.localAtual = addr;
      }
      if (v.cavaloId) {
        const cav = getCavaloById(v.cavaloId);
        if (cav) cav.telemetria = clone(v.telemetria);
      }
      moved++;
    } else if (v.tipoBau === 'Baú Frigorífico' && t.temperaturaC !== null) {
      const jitter = Number((((Date.now() % 7) - 3) * 0.1).toFixed(1));
      t.temperaturaC = Number(((getTempRangeForUnit(v) || 0) + jitter).toFixed(1));
      t.atualizadoEm = new Date().toISOString();
    }
  });

  cfg.ultimoSyncEm = new Date().toISOString();
  if (cfg.modo === 'simulador') {
    cfg.ultimoSyncStatus = 'simulador';
    cfg.ultimoSyncMsg = `Simulador atualizado (${moved} em movimento às ${formatNow().slice(-5)})`;
  }

  if (forceManual) {
    saveState();
    renderAll();
    showToast(`Simulador GPS avançou ${moved} rota(s) em trânsito.`);
  } else {
    refreshMapaDomWithoutFlicker();
  }
  return moved;
}

function toggleTelemetrySimulator() {
  const cfg = getRastreamentoConfig();
  cfg.simuladorAtivo = !cfg.simuladorAtivo;
  if (cfg.simuladorAtivo) cfg.modo = 'simulador';
  saveState();
  renderAll();
  showToast(cfg.simuladorAtivo ? 'Simulador GPS ativado!' : 'Simulador GPS pausado.');
}

function isGoogleMapProvider(provKey) {
  return String(provKey || '').startsWith('google_');
}

function isGoogleMapsReady(cfg) {
  const c = cfg || getRastreamentoConfig();
  return Boolean((c.googleMapsApiKey || '').trim()) || Boolean(window.google && window.google.maps);
}

function isGoogleMapsActive(cfg) {
  const c = cfg || getRastreamentoConfig();
  return c.mapaEngine === 'osm' && isGoogleMapProvider(c.mapaTileProvider) && isGoogleMapsReady(c);
}

function selectMapaUnit(unitKey) {
  mapaViewState.selectedKey = mapaViewState.selectedKey === unitKey ? null : unitKey;
  if (currentView === 'mapa_painel') {
    const units = getTrackedFleetUnits();
    const sel = units.find(u => u.key === unitKey);
    const cfg = getRastreamentoConfig();
    if (sel && sel.telemetria && cfg.mapaEngine === 'osm') {
      if (isGoogleMapsActive(cfg) && __gmapsMap) {
        if (typeof __gmapsMap.panTo === 'function') __gmapsMap.panTo({ lat: sel.telemetria.lat, lng: sel.telemetria.lng });
        if (typeof __gmapsMap.getZoom === 'function' && (__gmapsMap.getZoom() || 0) < 9 && typeof __gmapsMap.setZoom === 'function') {
          __gmapsMap.setZoom(9);
        }
      } else if (__leafletMap) {
        __leafletMap.setView([sel.telemetria.lat, sel.telemetria.lng], 9, { animate: true });
      }
    }
    refreshMapaDomWithoutFlicker();
  }
}

function openVehicleInMapa(kind, id) {
  mapaViewState.selectedKey = `${kind}:${id}`;
  currentModule = 'mapa';
  lastActiveModule = 'mapa';
  currentView = 'mapa_painel';
  subpanelFilter = 'todos';
  searchTerm = '';
  renderAll();
}

function setMapaZoom(delta) {
  if (delta === 0) {
    mapaViewState.zoom = 1;
    mapaViewState.panX = 0;
    mapaViewState.panY = 0;
  } else {
    mapaViewState.zoom = Math.min(3.5, Math.max(0.8, Number((mapaViewState.zoom + delta).toFixed(2))));
  }
  const cfg = getRastreamentoConfig();
  if (cfg.mapaEngine === 'osm') {
    if (isGoogleMapsActive(cfg) && __gmapsMap) {
      if (delta === 0) {
        if (typeof __gmapsMap.setCenter === 'function') __gmapsMap.setCenter({ lat: -23.5, lng: -46.8 });
        if (typeof __gmapsMap.setZoom === 'function') __gmapsMap.setZoom(6);
      } else if (typeof __gmapsMap.setZoom === 'function') {
        const curZ = typeof __gmapsMap.getZoom === 'function' ? (__gmapsMap.getZoom() || 6) : 6;
        __gmapsMap.setZoom(Math.max(3, Math.min(20, curZ + (delta > 0 ? 1 : -1))));
      }
    } else if (__leafletMap) {
      if (delta === 0) __leafletMap.setView([-23.5, -46.8], 6);
      else __leafletMap.setZoom(__leafletMap.getZoom() + (delta > 0 ? 1 : -1));
    }
  }
  refreshMapaDomWithoutFlicker();
}

function toggleMapaVisualMode() {
  const cfg = getRastreamentoConfig();
  cfg.mapaEngine = cfg.mapaEngine === 'osm' ? 'vetorial' : 'osm';
  if (cfg.mapaEngine === 'osm') {
    if ((cfg.googleMapsApiKey || '').trim() && !isGoogleMapProvider(cfg.mapaTileProvider)) {
      cfg.mapaTileProvider = 'google_roadmap';
    } else if (window.location.protocol === 'file:' && cfg.mapaTileProvider === 'osm') {
      cfg.mapaTileProvider = 'esri_ruas';
    }
  }
  saveState();
  renderAll();
  afterMapaRender();
}

function setMapaTileProvider(provKey) {
  const cfg = getRastreamentoConfig();
  if (isGoogleMapProvider(provKey) && !isGoogleMapsReady(cfg)) {
    showToast('Cole sua Chave API do Google Maps em Conector API / Teste para ativar o Google Maps. Usando Esri Ruas por enquanto.', 'error');
    cfg.mapaTileProvider = 'esri_ruas';
  } else if (window.location.protocol === 'file:' && provKey === 'osm') {
    showToast('OpenStreetMap exige servidor local (Iniciar-Sistema.bat). Usando Esri Ruas neste modo de arquivo.');
    cfg.mapaTileProvider = 'esri_ruas';
  } else {
    cfg.mapaTileProvider = provKey;
  }
  cfg.mapaEngine = 'osm';
  saveState();
  renderAll();
  afterMapaRender();
}

function toggleGoogleMapsTraffic() {
  const cfg = getRastreamentoConfig();
  cfg.googleMapsTraffic = cfg.googleMapsTraffic === false;
  saveState();
  if (__gmapsTrafficLayer && __gmapsMap && typeof __gmapsTrafficLayer.setMap === 'function') {
    __gmapsTrafficLayer.setMap(cfg.googleMapsTraffic ? __gmapsMap : null);
  }
  renderAll();
  afterMapaRender();
}

function saveGoogleMapsConfig(silent = false) {
  if (!requireSectorAccess('mapa', 'configurar Google Maps')) return false;
  const cfg = getRastreamentoConfig();
  const keyInput = document.getElementById('f-trk-gmaps-key');
  const provSelect = document.getElementById('f-trk-gmaps-provider');
  const trafficChk = document.getElementById('f-trk-gmaps-traffic');
  const hadKeyBefore = Boolean((cfg.googleMapsApiKey || '').trim());
  const nextKey = keyInput ? keyInput.value.trim() : (cfg.googleMapsApiKey || '');
  const keyChanged = nextKey !== (cfg.googleMapsApiKey || '');
  cfg.googleMapsApiKey = nextKey;
  if (keyChanged) {
    __gmapsAuthFailed = false;
    __gmapsFailed = false;
  }
  if (provSelect && provSelect.value) {
    if (!nextKey && isGoogleMapProvider(provSelect.value)) {
      cfg.mapaTileProvider = 'esri_ruas';
    } else if (!hadKeyBefore && nextKey && !isGoogleMapProvider(provSelect.value)) {
      cfg.mapaTileProvider = 'google_roadmap';
    } else {
      cfg.mapaTileProvider = provSelect.value;
    }
  } else if (nextKey && !isGoogleMapProvider(cfg.mapaTileProvider)) {
    cfg.mapaTileProvider = 'google_roadmap';
  }
  if (trafficChk) {
    cfg.googleMapsTraffic = Boolean(trafficChk.checked);
  }
  saveState();
  if (!silent) {
    renderAll();
    if (__gmapsLoadedKey && nextKey && __gmapsLoadedKey !== nextKey && window.google && window.google.maps) {
      showToast('Chave Google Maps atualizada! Recarregue a página (F5) se outro mapa já foi carregado nesta sessão.');
    } else {
      showToast(nextKey ? 'Google Maps configurado e pronto no Mapa ao Vivo!' : 'Chave Google Maps removida (usando mapas gratuitos).');
    }
  }
  return true;
}

function openGoogleMapsPainel() {
  if (document.getElementById('f-trk-gmaps-key')) {
    if (!saveGoogleMapsConfig(true)) return;
  }
  const cfg = getRastreamentoConfig();
  if ((cfg.googleMapsApiKey || '').trim() && !isGoogleMapProvider(cfg.mapaTileProvider)) {
    cfg.mapaTileProvider = 'google_roadmap';
  }
  cfg.mapaEngine = 'osm';
  saveState();
  switchView('mapa_painel');
  afterMapaRender();
}

function projectLatLngToVector(lat, lng, width = 960, height = 600) {
  const normX = (lng - MAP_VECTOR_BOUNDS.lngMin) / (MAP_VECTOR_BOUNDS.lngMax - MAP_VECTOR_BOUNDS.lngMin);
  const normY = (MAP_VECTOR_BOUNDS.latMax - lat) / (MAP_VECTOR_BOUNDS.latMax - MAP_VECTOR_BOUNDS.latMin);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const x = cx + ((normX * width) - cx) * mapaViewState.zoom + mapaViewState.panX;
  const y = cy + ((normY * height) - cy) * mapaViewState.zoom + mapaViewState.panY;
  return { x, y };
}

function filterMapaUnits(units) {
  return units.filter(u => {
    if (subpanelFilter === 'em_movimento' && !u.emMovimento) return false;
    if (subpanelFilter === 'carregada' && u.status !== 'carregada') return false;
    if (subpanelFilter === 'vazia' && (u.inMaintenance || u.status !== 'vazia')) return false;
    if (subpanelFilter === 'manutencao' && !u.inMaintenance) return false;
    if (subpanelFilter === 'alerta_sinal' && u.sinalStatus !== 'sem_sinal' && u.sinalStatus !== 'alerta') return false;
    if (subpanelFilter === 'frigorifico' && u.tipoBau !== 'Baú Frigorífico') return false;
    if (!searchTerm) return true;
    const hay = [
      u.placa, u.categoria, u.tipoBau, u.idRastreador, u.rastreadorPrincipal,
      u.motoristaNome, u.localAtual, u.telemetria?.enderecoAprox, u.carga?.destino, u.carga?.identificacao
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });
}

function buildMapaOverlayHtml(filteredUnits, selectedUnit, cfg) {
  const cityPins = [
    { name: 'São Paulo', lat: -23.5505, lng: -46.6333 },
    { name: 'Campinas', lat: -22.9056, lng: -47.0608 },
    { name: 'Santos', lat: -23.9608, lng: -46.3336 },
    { name: 'Rio de Janeiro', lat: -22.9068, lng: -43.1729 },
    { name: 'Belo Horizonte', lat: -19.9167, lng: -43.9345 },
    { name: 'Vitória', lat: -20.3155, lng: -40.3128 },
    { name: 'Curitiba', lat: -25.4284, lng: -49.2733 },
    { name: 'Joinville', lat: -26.3044, lng: -48.8487 },
    { name: 'Porto Alegre', lat: -30.0346, lng: -51.2177 },
    { name: 'Ribeirão Preto', lat: -21.1767, lng: -47.8208 }
  ];

  const pt = (lat, lng) => projectLatLngToVector(lat, lng, 960, 600);
  const pathPts = arr => arr.map(([la, lo], i) => {
    const p = pt(la, lo);
    return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }).join(' ');

  const routesSvg = filteredUnits.filter(u => u.emMovimento).map(u => {
    const t = u.telemetria;
    const o = pt(t.originLat, t.originLng);
    const cur = pt(t.lat, t.lng);
    const d = pt(t.destLat, t.destLng);
    const isSel = u.key === mapaViewState.selectedKey;
    return `
      <line x1="${o.x.toFixed(1)}" y1="${o.y.toFixed(1)}" x2="${cur.x.toFixed(1)}" y2="${cur.y.toFixed(1)}" stroke="${u.pinColor}" stroke-width="${isSel ? 3 : 2}" stroke-opacity="0.85" />
      <line x1="${cur.x.toFixed(1)}" y1="${cur.y.toFixed(1)}" x2="${d.x.toFixed(1)}" y2="${d.y.toFixed(1)}" stroke="${u.pinColor}" stroke-width="${isSel ? 2.5 : 1.5}" stroke-dasharray="5 5" stroke-opacity="0.5" />
      <circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="4" fill="#ffffff" stroke="${u.pinColor}" stroke-width="2" />
    `;
  }).join('');

  // Separar marcadores próximos para evitar sobreposição visual em pátios/garagens
  const placed = [];
  const placedUnits = filteredUnits.map(u => {
    const t = u.telemetria;
    const rawPos = pt(t.lat, t.lng);
    let sx = rawPos.x;
    let sy = rawPos.y;
    const collides = (px, py) => placed.some(q => Math.abs(q.x - px) < 76 && Math.abs(q.y - py) < 58);

    if (!u.emMovimento && collides(sx, sy)) {
      let resolved = false;
      for (let ring = 1; ring <= 4 && !resolved; ring++) {
        const radius = 56 + (ring - 1) * 52;
        const steps = 8 + ring * 4;
        for (let k = 0; k < steps; k++) {
          const ang = (Math.PI * 2 * k) / steps - Math.PI / 2;
          const cx = Math.min(910, Math.max(50, rawPos.x + Math.cos(ang) * radius));
          const cy = Math.min(545, Math.max(55, rawPos.y + Math.sin(ang) * (radius * 0.78)));
          if (!collides(cx, cy)) {
            sx = cx;
            sy = cy;
            resolved = true;
            break;
          }
        }
      }
    }
    placed.push({ x: sx, y: sy });
    return { u, t, rawPos, sx, sy };
  });

  const spiderSvg = placedUnits
    .filter(({ rawPos, sx, sy }) => Math.hypot(sx - rawPos.x, sy - rawPos.y) > 4)
    .map(({ u, rawPos, sx, sy }) => `<line x1="${rawPos.x.toFixed(1)}" y1="${rawPos.y.toFixed(1)}" x2="${sx.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="${u.pinColor}" stroke-width="1" stroke-dasharray="2 3" stroke-opacity="0.45" />`)
    .join('');

  const markersHtml = placedUnits.map(({ u, t, sx, sy }) => {
    const leftPct = ((sx / 960) * 100).toFixed(2);
    const topPct = ((sy / 600) * 100).toFixed(2);
    const isSel = u.key === mapaViewState.selectedKey;
    const isCold = u.tipoBau === 'Baú Frigorífico';
    return `
      <button type="button"
              class="mapa-vehicle-marker ${isSel ? 'selected' : ''} ${u.emMovimento ? 'is-moving' : ''}"
              style="left:${leftPct}%; top:${topPct}%; --pin-color:${u.pinColor};"
              onclick="selectMapaUnit('${u.key}')"
              title="${escapeHtml(u.categoria)} ${escapeHtml(u.placa)} • ${escapeHtml(t.enderecoAprox || u.localAtual)}">
        <span class="mapa-vehicle-pin">
          ${getMapVehicleIconSvg(u.categoria, 24, { bitremPosicao: u.bitremPosicao })}
          ${isCold ? `<span class="mapa-pin-cold" title="Baú Frigorífico">❄</span>` : ''}
        </span>
        <span class="mapa-pin-plate">
          ${escapeHtml(u.placa)}${u.emMovimento ? `<span class="mapa-pin-speed">${Math.round(t.velocidadeKmh || 0)}km/h</span>` : ''}${isCold && t.temperaturaC !== null ? `<span class="mapa-pin-speed">${t.temperaturaC}°C</span>` : ''}
        </span>
      </button>
    `;
  }).join('');

  return { cityPins, pt, pathPts, routesSvg: routesSvg + spiderSvg, markersHtml };
}

const MAPA_TILE_PROVIDERS = {
  google_roadmap: {
    label: 'Google Maps — Ruas',
    engine: 'google',
    mapTypeId: 'roadmap'
  },
  google_hybrid: {
    label: 'Google Maps — Híbrido',
    engine: 'google',
    mapTypeId: 'hybrid'
  },
  google_satellite: {
    label: 'Google Maps — Satélite',
    engine: 'google',
    mapTypeId: 'satellite'
  },
  google_terrain: {
    label: 'Google Maps — Terreno',
    engine: 'google',
    mapTypeId: 'terrain'
  },
  esri_ruas: {
    label: 'Esri Ruas (Gratuito)',
    engine: 'leaflet',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    opts: { maxZoom: 18, attribution: 'Tiles &copy; Esri' }
  },
  carto_voyager: {
    label: 'CARTO Ruas (Gratuito)',
    engine: 'leaflet',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    opts: { subdomains: 'abcd', maxZoom: 19, attribution: '&copy; CARTO &copy; OpenStreetMap' }
  },
  esri_satelite: {
    label: 'Esri Satélite (Gratuito)',
    engine: 'leaflet',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    opts: { maxZoom: 18, attribution: 'Tiles &copy; Esri Imagery' }
  },
  osm: {
    label: 'OpenStreetMap (Localhost)',
    engine: 'leaflet',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    opts: { maxZoom: 18, attribution: '&copy; OpenStreetMap' }
  }
};

function renderMapaDetailOverlayHtml(selectedUnit) {
  if (!selectedUnit) return '';
  const t = selectedUnit.telemetria;
  return `
    <div class="mapa-detail-float">
      <div class="mapa-unit-top">
        <div class="mapa-unit-plate">
          <span style="color:${selectedUnit.pinColor};display:inline-flex;">${getMapVehicleIconSvg(selectedUnit.categoria, 22, { bitremPosicao: selectedUnit.bitremPosicao })}</span>
          <span>${escapeHtml(selectedUnit.placa)}</span>
          <span class="badge ${selectedUnit.categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(selectedUnit.categoria)}">${escapeHtml(selectedUnit.categoria)}</span>
        </div>
        <button type="button" class="btn-remove-sm" onclick="selectMapaUnit('${selectedUnit.key}')">✕</button>
      </div>
      <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(selectedUnit.modelo)}</div>
      <div class="meta-pills-row">
        <span class="meta-pill ${selectedUnit.emMovimento ? 'ok' : ''}">${Math.round(t.velocidadeKmh || 0)} km/h</span>
        <span class="meta-pill">${t.ignicao ? 'Ignição ON' : 'Ignição OFF'}</span>
        ${t.temperaturaC !== null && t.temperaturaC !== undefined ? `<span class="meta-pill">${t.temperaturaC}°C Baú</span>` : ''}
        ${selectedUnit.idRastreador ? `<span class="meta-pill">ID ${escapeHtml(selectedUnit.idRastreador)}</span>` : ''}
      </div>
      <div class="info-line" style="font-size:12px;">${icon('pin', 13)} <span><strong>Posição:</strong> ${escapeHtml(t.enderecoAprox || selectedUnit.localAtual)}</span></div>
      <div style="font-size:11px; color:#64748b;">Lat ${Number(t.lat).toFixed(4)} • Lng ${Number(t.lng).toFixed(4)} • Fonte: ${t.fonte === 'api' ? 'API Rastreador' : 'Simulador'}</div>
      ${selectedUnit.motoristaNome ? `<div class="info-line" style="font-size:12px;">${icon('user', 12)} ${escapeHtml(selectedUnit.motoristaNome)}</div>` : ''}
      ${selectedUnit.carga ? `<div class="info-line" style="font-size:12px;">${icon('box', 12)} ${escapeHtml(selectedUnit.carga.identificacao)} → ${escapeHtml(selectedUnit.carga.destino || '')}</div>` : ''}
      <div style="display:flex; gap:6px; margin-top:2px;">
        ${selectedUnit.kind === 'veiculo' ? `<button type="button" class="btn btn-sm btn-outline btn-flex" onclick="jumpToPanelCard('${selectedUnit.id}')">Ir ao Painel</button>` : ''}
        <button type="button" class="btn btn-sm btn-outline btn-flex" onclick="openModal('gr_editar_veiculo', '${selectedUnit.key}')">Ficha GR / GPS</button>
      </div>
    </div>
  `;
}

function renderMapaStageInner(filteredUnits, selectedUnit, cfg) {
  const showOsm = cfg.mapaEngine === 'osm';
  const useGoogle = isGoogleMapsActive(cfg);
  const gmapsReady = isGoogleMapsReady(cfg);
  const overlay = buildMapaOverlayHtml(filteredUnits, selectedUnit, cfg);
  const provKey = cfg.mapaTileProvider || 'esri_ruas';

  const hudHtml = `
    <div class="mapa-hud-top">
      <div class="mapa-hud-bar">
        <span class="dot ${cfg.modo === 'simulador' ? 'dot-purple' : 'dot-green'}"></span>
        <span><strong>${cfg.modo === 'simulador' ? 'Simulador GPS' : (cfg.modo === 'webhook_local' ? 'Webhook Local' : escapeHtml(cfg.provedor))}</strong></span>
        <span style="color:#64748b;">• ${escapeHtml(cfg.ultimoSyncMsg || 'Online')}</span>
      </div>
      <div class="mapa-hud-bar">
        ${showOsm ? `
          <select class="select-filter" style="padding:4px 8px;font-size:11.5px;min-height:28px;" onchange="setMapaTileProvider(this.value)" title="Escolher mapa base">
            ${Object.entries(MAPA_TILE_PROVIDERS).map(([k, info]) => {
              const suffix = info.engine === 'google' && !gmapsReady ? ' (requer chave API)' : '';
              return `<option value="${k}" ${provKey === k ? 'selected' : ''}>${escapeHtml(info.label + suffix)}</option>`;
            }).join('')}
          </select>
          ${useGoogle ? `
            <button type="button" class="btn btn-sm ${cfg.googleMapsTraffic !== false ? 'btn-green' : 'btn-outline'}" onclick="toggleGoogleMapsTraffic()" title="Exibir ou ocultar trânsito ao vivo">
              Trânsito
            </button>
          ` : (!gmapsReady ? `
            <button type="button" class="btn btn-sm btn-outline" onclick="switchView('mapa_integracao')" title="Inserir Chave API do Google Maps">
              Conectar Google Maps
            </button>
          ` : '')}
        ` : ''}
        <button type="button" class="btn btn-sm ${showOsm ? 'btn-blue' : 'btn-outline'}" onclick="toggleMapaVisualMode()">
          ${showOsm ? 'Voltar ao Mapa Vetorial' : 'Mapa Real (Ruas)'}
        </button>
        <button type="button" class="btn btn-sm btn-outline" onclick="setMapaZoom(0.25)" title="Mais zoom">+</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="setMapaZoom(-0.25)" title="Menos zoom">-</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="setMapaZoom(0)" title="Ajustar visualização">Ajustar</button>
      </div>
    </div>
  `;

  const legendHtml = `
    <div class="mapa-legend-float">
      <span><span class="dot dot-purple" style="display:inline-block;margin-right:4px;"></span>Em Viagem</span>
      <span><span class="dot dot-blue" style="display:inline-block;margin-right:4px;"></span>Carregada</span>
      <span><span class="dot dot-green" style="display:inline-block;margin-right:4px;"></span>Vazia/Solo</span>
      <span><span class="dot dot-amber" style="display:inline-block;margin-right:4px;"></span>Oficina</span>
      <span><span class="dot dot-red" style="display:inline-block;margin-right:4px;"></span>Alerta GPS</span>
    </div>
  `;

  const detailCardHtml = renderMapaDetailOverlayHtml(selectedUnit);

  const vectorSvg = `
    <div class="mapa-vector-stage" ${showOsm ? 'style="display:none;"' : ''}>
      <svg class="mapa-vector-svg" viewBox="0 0 960 600" preserveAspectRatio="xMidYMid slice">
        <defs>
          <pattern id="mapaGrid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path d="M 48 0 L 0 0 0 48" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="960" height="600" fill="url(#mapaGrid)" />
        <!-- Eixos Rodoviários Principais Sul / Sudeste -->
        <g fill="none" stroke="rgba(100,116,139,0.28)" stroke-width="2.2" stroke-linecap="round">
          <path d="${overlay.pathPts([[-23.55,-46.63],[-23.18,-45.88],[-22.90,-43.17]])}" />
          <path d="${overlay.pathPts([[-23.55,-46.63],[-21.76,-46.00],[-19.91,-43.93]])}" />
          <path d="${overlay.pathPts([[-23.55,-46.63],[-22.90,-47.06],[-21.17,-47.82]])}" />
          <path d="${overlay.pathPts([[-23.55,-46.63],[-23.50,-47.45]])}" />
          <path d="${overlay.pathPts([[-23.55,-46.63],[-23.96,-46.33]])}" />
          <path d="${overlay.pathPts([[-23.55,-46.63],[-24.50,-47.84],[-25.42,-49.27],[-26.30,-48.84],[-27.59,-48.54],[-30.03,-51.21]])}" />
          <path d="${overlay.pathPts([[-19.91,-43.93],[-20.31,-40.31]])}" />
        </g>
        <!-- Rotas Ativas -->
        ${overlay.routesSvg}
        <!-- Hubs e Cidades -->
        ${overlay.cityPins.map(c => {
          const p = overlay.pt(c.lat, c.lng);
          return `<g>
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="#94a3b8" />
            <text x="${(p.x + 7).toFixed(1)}" y="${(p.y + 3).toFixed(1)}" font-size="10.5" font-weight="600" fill="#cbd5e1">${escapeHtml(c.name)}</text>
          </g>`;
        }).join('')}
      </svg>
      <div class="mapa-markers-layer">${overlay.markersHtml}</div>
    </div>
  `;

  return `
    ${hudHtml}
    <div id="mapa-gmaps-host" class="mapa-gmaps-host" ${useGoogle ? '' : 'style="display:none;"'}></div>
    <div id="mapa-leaflet-host" class="mapa-leaflet-host" ${(showOsm && !useGoogle) ? '' : 'style="display:none;"'}></div>
    ${vectorSvg}
    ${legendHtml}
    <div id="mapa-detail-overlay">${detailCardHtml}</div>
  `;
}

function renderMapaSidebarListHtml(filteredUnits) {
  if (!filteredUnits.length) {
    return '<div class="empty-state">Nenhum veículo para o filtro selecionado.</div>';
  }
  return filteredUnits.map(u => {
    const t = u.telemetria;
    const isSel = u.key === mapaViewState.selectedKey;
    return `
      <button type="button" class="mapa-unit-row ${isSel ? 'selected' : ''}" onclick="selectMapaUnit('${u.key}')">
        <div class="mapa-unit-top">
          <span class="mapa-unit-plate">
            <span style="color:${u.pinColor};display:inline-flex;">${getMapVehicleIconSvg(u.categoria, 20, { bitremPosicao: u.bitremPosicao })}</span>
            <span>${escapeHtml(u.placa)}</span>
            <span class="badge ${u.categoria === 'Cavalo' ? 'badge-gray' : getCategoryBadgeClass(u.categoria)}">${escapeHtml(u.categoria)}</span>
          </span>
          <span class="badge ${u.statusVisual === 'alerta_sinal' ? 'badge-red' : (u.inMaintenance ? 'badge-amber' : (u.emMovimento ? 'badge-purple' : (u.status === 'carregada' ? 'badge-blue' : 'badge-green')))}">
            ${escapeHtml(u.statusLabel)}
          </span>
        </div>
        <div class="mapa-unit-loc">${icon('pin', 11)} ${escapeHtml(t.enderecoAprox || u.localAtual)}</div>
        <div class="mapa-unit-meta">
          <span>${u.emMovimento ? `${Math.round(t.velocidadeKmh)} km/h • Ligado` : (t.ignicao ? 'Parado (Ligado)' : 'Estacionado')}${t.temperaturaC !== null && t.temperaturaC !== undefined ? ` • ${t.temperaturaC}°C` : ''}</span>
          <span>${u.idRastreador ? escapeHtml(u.idRastreador) : 'GPS'}</span>
        </div>
      </button>
    `;
  }).join('');
}

function renderMapaPainel() {
  const allUnits = getTrackedFleetUnits();
  const filtered = filterMapaUnits(allUnits);
  const cfg = getRastreamentoConfig();
  if (!mapaViewState.selectedKey && filtered.length) {
    const moving = filtered.find(u => u.emMovimento);
    if (moving) mapaViewState.selectedKey = moving.key;
  }
  const selectedUnit = allUnits.find(u => u.key === mapaViewState.selectedKey) || null;

  return `
    <div class="mapa-workspace">
      <aside class="mapa-sidebar-panel">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <strong style="font-size:13px; color:var(--text-main);">Unidades Rastreadas (${filtered.length})</strong>
          <span class="meta-pill">${cfg.modo === 'simulador' ? 'Simulador' : 'API'}</span>
        </div>
        <div class="mapa-unit-list" id="mapa-unit-list">
          ${renderMapaSidebarListHtml(filtered)}
        </div>
      </aside>
      <section class="mapa-canvas-shell" id="mapa-canvas-shell">
        ${renderMapaStageInner(filtered, selectedUnit, cfg)}
      </section>
    </div>
  `;
}

let __FcGmapsOverlayClass = null;

function clearGmapsEntities() {
  __gmapsOverlays.forEach(o => { try { o.setMap(null); } catch {} });
  __gmapsOverlays = [];
  __gmapsPolylines.forEach(p => { try { p.setMap(null); } catch {} });
  __gmapsPolylines = [];
}

function destroyGmapsInstance() {
  clearGmapsEntities();
  if (__gmapsTrafficLayer) {
    try { __gmapsTrafficLayer.setMap(null); } catch {}
    __gmapsTrafficLayer = null;
  }
  __gmapsMap = null;
}

function destroyLeafletInstance() {
  if (__leafletMap) {
    try { __leafletMap.remove(); } catch {}
    __leafletMap = null;
  }
  __leafletLayerGroup = null;
}

function refreshMapaDomWithoutFlicker() {
  if (currentView !== 'mapa_painel') return;
  const allUnits = getTrackedFleetUnits();
  const filtered = filterMapaUnits(allUnits);
  const cfg = getRastreamentoConfig();
  const selectedUnit = allUnits.find(u => u.key === mapaViewState.selectedKey) || null;

  const listEl = document.getElementById('mapa-unit-list');
  const shellEl = document.getElementById('mapa-canvas-shell');
  const detailEl = document.getElementById('mapa-detail-overlay');
  if (listEl) listEl.innerHTML = renderMapaSidebarListHtml(filtered);
  if (shellEl && cfg.mapaEngine !== 'osm') {
    shellEl.innerHTML = renderMapaStageInner(filtered, selectedUnit, cfg);
  } else if (cfg.mapaEngine === 'osm') {
    if (detailEl) detailEl.innerHTML = renderMapaDetailOverlayHtml(selectedUnit);
    if (isGoogleMapsActive(cfg)) {
      syncGmapsMarkers(filtered);
    } else {
      syncLeafletMarkers(filtered);
    }
  }
}

function buildMapaVehiclePinHtml(u, isSel) {
  const t = u.telemetria;
  const isCold = u.tipoBau === 'Baú Frigorífico';
  return `
    <div class="mapa-vehicle-marker ${isSel ? 'selected' : ''} ${u.emMovimento ? 'is-moving' : ''}" style="--pin-color:${u.pinColor}; position:relative; transform:none;">
      <span class="mapa-vehicle-pin">
        ${getMapVehicleIconSvg(u.categoria, 24, { bitremPosicao: u.bitremPosicao })}
        ${isCold ? `<span class="mapa-pin-cold" title="Baú Frigorífico">❄</span>` : ''}
      </span>
      <span class="mapa-pin-plate">${escapeHtml(u.placa)}${u.emMovimento ? `<span class="mapa-pin-speed">${Math.round(t.velocidadeKmh)}km/h</span>` : ''}${isCold && t.temperaturaC !== null ? `<span class="mapa-pin-speed">${t.temperaturaC}°C</span>` : ''}</span>
    </div>
  `;
}

function syncLeafletMarkers(units) {
  if (!__leafletMap || !__leafletLayerGroup || typeof window.L === 'undefined') return;
  __leafletLayerGroup.clearLayers();
  units.forEach(u => {
    const t = u.telemetria;
    if (!t || typeof t.lat !== 'number' || typeof t.lng !== 'number') return;
    if (u.emMovimento) {
      window.L.polyline([[t.originLat, t.originLng], [t.lat, t.lng]], { color: u.pinColor, weight: 3, opacity: 0.85 }).addTo(__leafletLayerGroup);
      window.L.polyline([[t.lat, t.lng], [t.destLat, t.destLng]], { color: u.pinColor, weight: 2, dashArray: '5,6', opacity: 0.55 }).addTo(__leafletLayerGroup);
    }
    const isSel = u.key === mapaViewState.selectedKey;
    const iconHtml = buildMapaVehiclePinHtml(u, isSel);
    const divIcon = window.L.divIcon({ className: '', html: iconHtml, iconSize: [74, 62], iconAnchor: [37, 24] });
    const marker = window.L.marker([t.lat, t.lng], { icon: divIcon }).addTo(__leafletLayerGroup);
    marker.on('click', () => selectMapaUnit(u.key));
  });
}

function ensureGmapsOverlayClass() {
  if (__FcGmapsOverlayClass || typeof window.google === 'undefined' || !window.google.maps || typeof window.google.maps.OverlayView !== 'function') {
    return __FcGmapsOverlayClass;
  }
  __FcGmapsOverlayClass = class extends window.google.maps.OverlayView {
    constructor(lat, lng, html, unitKey) {
      super();
      this.lat = lat;
      this.lng = lng;
      this.html = html;
      this.unitKey = unitKey;
      this.div = null;
    }
    onAdd() {
      const div = document.createElement('div');
      div.style.position = 'absolute';
      div.style.cursor = 'pointer';
      div.style.transform = 'translate(-50%, -24px)';
      div.innerHTML = this.html;
      div.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectMapaUnit(this.unitKey);
      });
      this.div = div;
      const panes = this.getPanes();
      if (panes && panes.overlayMouseTarget) panes.overlayMouseTarget.appendChild(div);
    }
    draw() {
      if (!this.div) return;
      const proj = this.getProjection();
      if (!proj) return;
      const pt = proj.fromLatLngToDivPixel(new window.google.maps.LatLng(this.lat, this.lng));
      if (!pt) return;
      this.div.style.left = `${Math.round(pt.x)}px`;
      this.div.style.top = `${Math.round(pt.y)}px`;
    }
    onRemove() {
      if (this.div && this.div.parentNode) {
        this.div.parentNode.removeChild(this.div);
      }
      this.div = null;
    }
  };
  return __FcGmapsOverlayClass;
}

function syncGmapsMarkers(units) {
  if (!__gmapsMap || typeof window.google === 'undefined' || !window.google.maps) return;
  clearGmapsEntities();
  const cfg = getRastreamentoConfig();

  if (typeof window.google.maps.TrafficLayer === 'function') {
    if (!__gmapsTrafficLayer) __gmapsTrafficLayer = new window.google.maps.TrafficLayer();
    if (typeof __gmapsTrafficLayer.setMap === 'function') {
      __gmapsTrafficLayer.setMap(cfg.googleMapsTraffic !== false ? __gmapsMap : null);
    }
  }

  const OverlayCls = ensureGmapsOverlayClass();
  units.forEach(u => {
    const t = u.telemetria;
    if (!t || typeof t.lat !== 'number' || typeof t.lng !== 'number') return;
    if (u.emMovimento && typeof window.google.maps.Polyline === 'function') {
      const pastLine = new window.google.maps.Polyline({
        path: [{ lat: t.originLat, lng: t.originLng }, { lat: t.lat, lng: t.lng }],
        strokeColor: u.pinColor,
        strokeOpacity: 0.85,
        strokeWeight: 3,
        map: __gmapsMap
      });
      const futureLine = new window.google.maps.Polyline({
        path: [{ lat: t.lat, lng: t.lng }, { lat: t.destLat, lng: t.destLng }],
        strokeColor: u.pinColor,
        strokeOpacity: 0,
        strokeWeight: 2,
        icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.65, scale: 3 }, offset: '0', repeat: '12px' }],
        map: __gmapsMap
      });
      __gmapsPolylines.push(pastLine, futureLine);
    }

    const isSel = u.key === mapaViewState.selectedKey;
    if (OverlayCls) {
      const ov = new OverlayCls(t.lat, t.lng, buildMapaVehiclePinHtml(u, isSel), u.key);
      ov.setMap(__gmapsMap);
      __gmapsOverlays.push(ov);
    } else if (typeof window.google.maps.Marker === 'function') {
      const mk = new window.google.maps.Marker({
        position: { lat: t.lat, lng: t.lng },
        map: __gmapsMap,
        title: u.placa
      });
      if (typeof mk.addListener === 'function') {
        mk.addListener('click', () => selectMapaUnit(u.key));
      }
      __gmapsOverlays.push(mk);
    }
  });
}

function afterMapaRender() {
  const cfg = getRastreamentoConfig();
  if (cfg.mapaEngine !== 'osm') return;

  if (isGoogleMapsActive(cfg)) {
    destroyLeafletInstance();
    const host = document.getElementById('mapa-gmaps-host');
    if (!host) return;

    const initGmaps = () => {
      if (typeof window.google === 'undefined' || !window.google.maps || typeof window.google.maps.Map !== 'function') return;
      const provKey = cfg.mapaTileProvider || 'google_roadmap';
      const prov = MAPA_TILE_PROVIDERS[provKey] || MAPA_TILE_PROVIDERS.google_roadmap;
      const mapTypeId = prov.mapTypeId || 'roadmap';
      const hostMatches = __gmapsMap && typeof __gmapsMap.getDiv === 'function' && __gmapsMap.getDiv() === host;
      if (!hostMatches) {
        destroyGmapsInstance();
        __gmapsMap = new window.google.maps.Map(host, {
          center: { lat: -23.5, lng: -46.8 },
          zoom: 6,
          mapTypeId,
          mapTypeControl: false,
          streetViewControl: true,
          fullscreenControl: false,
          zoomControl: false,
          gestureHandling: 'greedy'
        });
      } else if (typeof __gmapsMap.setMapTypeId === 'function') {
        __gmapsMap.setMapTypeId(mapTypeId);
      }
      syncGmapsMarkers(filterMapaUnits(getTrackedFleetUnits()));
    };

    if (typeof window.google !== 'undefined' && window.google.maps && typeof window.google.maps.Map === 'function') {
      initGmaps();
      return;
    }

    const apiKey = (cfg.googleMapsApiKey || '').trim();
    if (!apiKey || __gmapsAuthFailed || __gmapsFailed) {
      cfg.mapaTileProvider = 'esri_ruas';
      saveState();
      renderAll();
      afterMapaRender();
      return;
    }
    if (__gmapsLoading) return;
    __gmapsLoading = true;
    __gmapsLoadedKey = apiKey;

    window.gm_authFailure = () => {
      __gmapsAuthFailed = true;
      __gmapsLoading = false;
      destroyGmapsInstance();
      const c = getRastreamentoConfig();
      if (isGoogleMapProvider(c.mapaTileProvider)) {
        c.mapaTileProvider = 'esri_ruas';
        saveState();
        renderAll();
        afterMapaRender();
      }
      showToast('Chave Google Maps recusada (verifique API ativada e restrição HTTP no Google Cloud). Usando Esri Ruas como alternativa.', 'error');
    };

    window.__onFcGmapsLoaded = () => {
      __gmapsLoading = false;
      const c = getRastreamentoConfig();
      if (currentView === 'mapa_painel' && isGoogleMapsActive(c) && !__gmapsAuthFailed) {
        initGmaps();
      }
    };

    const scr = document.createElement('script');
    scr.async = true;
    scr.defer = true;
    scr.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&loading=async&callback=__onFcGmapsLoaded`;
    scr.onerror = () => {
      __gmapsLoading = false;
      __gmapsFailed = true;
      const c = getRastreamentoConfig();
      c.mapaTileProvider = 'esri_ruas';
      saveState();
      showToast('Google Maps indisponível no momento — usando Esri Ruas como fallback.', 'error');
      renderAll();
      afterMapaRender();
    };
    document.head.appendChild(scr);
    return;
  }

  destroyGmapsInstance();
  const host = document.getElementById('mapa-leaflet-host');
  if (!host) return;

  if (window.location.protocol === 'file:' && cfg.mapaTileProvider === 'osm') {
    cfg.mapaTileProvider = 'esri_ruas';
    saveState();
  }

  const initMap = () => {
    if (typeof window.L === 'undefined') return;
    destroyLeafletInstance();
    __leafletMap = window.L.map(host, { zoomControl: false }).setView([-23.5, -46.8], 6);
    const provKey = cfg.mapaTileProvider || 'esri_ruas';
    const prov = (MAPA_TILE_PROVIDERS[provKey] && MAPA_TILE_PROVIDERS[provKey].url) ? MAPA_TILE_PROVIDERS[provKey] : MAPA_TILE_PROVIDERS.esri_ruas;
    const layer = window.L.tileLayer(prov.url, prov.opts).addTo(__leafletMap);
    let tileErrCount = 0;
    layer.on('tileerror', () => {
      tileErrCount++;
      if (tileErrCount === 4 && currentView === 'mapa_painel' && cfg.mapaEngine === 'osm') {
        if (provKey === 'osm' || provKey === 'carto_voyager') {
          cfg.mapaTileProvider = 'esri_ruas';
          saveState();
          renderAll();
          afterMapaRender();
          showToast('Provedor anterior bloqueou tiles — alternando para Esri Ruas.');
        } else if (provKey === 'esri_ruas') {
          cfg.mapaTileProvider = 'carto_voyager';
          saveState();
          renderAll();
          afterMapaRender();
          showToast('Tentando CARTO Ruas...');
        } else {
          cfg.mapaEngine = 'vetorial';
          saveState();
          renderAll();
          showToast('Mapa externo indisponível sem internet — usando Mapa Vetorial.');
        }
      }
    });
    __leafletLayerGroup = window.L.layerGroup().addTo(__leafletMap);
    syncLeafletMarkers(filterMapaUnits(getTrackedFleetUnits()));
  };

  if (typeof window.L !== 'undefined') {
    initMap();
    return;
  }
  if (__leafletLoading || __leafletFailed) {
    if (__leafletFailed) {
      cfg.mapaEngine = 'vetorial';
      saveState();
      renderAll();
    }
    return;
  }
  __leafletLoading = true;

  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  document.head.appendChild(css);

  const scr = document.createElement('script');
  scr.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  scr.onload = () => {
    __leafletLoading = false;
    if (currentView === 'mapa_painel' && getRastreamentoConfig().mapaEngine === 'osm') initMap();
  };
  scr.onerror = () => {
    __leafletLoading = false;
    __leafletFailed = true;
    cfg.mapaEngine = 'vetorial';
    showToast('OpenStreetMap indisponível sem internet — usando Mapa Vetorial rápido.');
    refreshMapaDomWithoutFlicker();
  };
  document.head.appendChild(scr);
}

function renderMapaFrotaTabela() {
  const units = filterMapaUnits(getTrackedFleetUnits());
  if (!units.length) {
    return '<div class="empty-state">Nenhuma unidade encontrada para telemetria.</div>';
  }
  return `
    <div class="admin-shell">
      <div class="data-table-card">
        <div class="admin-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Veículo / Tipo</th>
                <th>Rastreador / Sinal</th>
                <th>Localização Atual / Rota</th>
                <th>Lat / Lng</th>
                <th>Velocidade / Ignição</th>
                <th>Temp. Baú</th>
                <th style="text-align:right">Ação</th>
              </tr>
            </thead>
            <tbody>
              ${units.map(u => {
                const t = u.telemetria;
                const sig = getGrSignalBadgeInfo(u.sinalStatus);
                return `
                  <tr>
                    <td>
                      <div style="display:flex;align-items:center;gap:8px;">
                        <span style="color:${u.pinColor};display:inline-flex;">${getMapVehicleIconSvg(u.categoria, 22, { bitremPosicao: u.bitremPosicao })}</span>
                        <div>
                          <strong>${escapeHtml(u.placa)}</strong>
                          <div style="font-size:11.5px;color:#64748b;">${escapeHtml(u.categoria)}${u.tipoBau ? ` • ${escapeHtml(u.tipoBau)}` : ''}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div>${escapeHtml(u.idRastreador || 'Sem ID')}</div>
                      <span class="badge ${sig.badgeClass}" style="margin-top:2px;">${escapeHtml(sig.label)}</span>
                    </td>
                    <td style="max-width:260px;">
                      <div style="font-weight:600;color:var(--text-main);">${escapeHtml(t.enderecoAprox || u.localAtual)}</div>
                      <div style="font-size:11px;color:#64748b;">${u.motoristaNome ? `Mot.: ${escapeHtml(u.motoristaNome)}` : escapeHtml(u.statusLabel)}</div>
                    </td>
                    <td style="font-family:monospace;font-size:11.5px;">${Number(t.lat).toFixed(4)}, ${Number(t.lng).toFixed(4)}</td>
                    <td>
                      <strong>${Math.round(t.velocidadeKmh || 0)} km/h</strong>
                      <div style="font-size:11px;color:${t.ignicao ? '#059669' : '#64748b'};">${t.ignicao ? 'Ignição Ligada' : 'Desligada'}</div>
                    </td>
                    <td>${t.temperaturaC !== null && t.temperaturaC !== undefined ? `<strong>${t.temperaturaC}°C</strong>` : '—'}</td>
                    <td style="text-align:right;">
                      <button type="button" class="btn btn-sm btn-outline" onclick="openVehicleInMapa('${u.kind}', '${u.id}')">Ver no Mapa</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

// =========================================================
// CAMADA CONECTORA PARA API DE RASTREADOR & TESTES DO GERENTE
// =========================================================

function normalizePlateKey(str) {
  return String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function readJsonPath(obj, pathStr) {
  if (!pathStr || !obj) return obj;
  return String(pathStr).split('.').reduce((acc, key) => (acc && acc[key] !== undefined ? acc[key] : undefined), obj);
}

function extractTelemetryArray(payload, customRoot = '') {
  const root = customRoot ? readJsonPath(payload, customRoot) : payload;
  if (Array.isArray(root)) return root;
  if (root && typeof root === 'object') {
    for (const k of ['positions', 'vehicles', 'items', 'data', 'posicoes', 'veiculos', 'tracking', 'content', 'rows', 'results']) {
      if (Array.isArray(root[k])) return root[k];
    }
    if (root.lat !== undefined || root.latitude !== undefined || root.placa !== undefined || root.plate !== undefined) {
      return [root];
    }
  }
  return [];
}

function pickFieldWithAliases(obj, primary, aliases = []) {
  if (!obj || typeof obj !== 'object') return undefined;
  const keys = [primary, ...aliases].filter(Boolean);
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  }
  return undefined;
}

function applyExternalTelemetryRecords(records, sourceLabel = 'API Rastreador') {
  const cfg = getRastreamentoConfig();
  const map = cfg.mapeamentoCampos || {};
  const list = Array.isArray(records) ? records : [];
  let matched = 0;

  const findUnitForPacket = (plateVal, trackerVal) => {
    const pNorm = normalizePlateKey(plateVal);
    const tNorm = normalizePlateKey(trackerVal);
    for (const v of (state.veiculosCarga || [])) {
      if (pNorm && normalizePlateKey(v.placa) === pNorm) return { kind: 'veiculo', unit: v };
      if (tNorm && normalizePlateKey(v.gr?.idRastreador) === tNorm) return { kind: 'veiculo', unit: v };
    }
    for (const c of (state.cavalos || [])) {
      if (pNorm && normalizePlateKey(c.placa) === pNorm) return { kind: 'cavalo', unit: c };
      if (tNorm && normalizePlateKey(c.gr?.idRastreador) === tNorm) return { kind: 'cavalo', unit: c };
    }
    return null;
  };

  list.forEach(pkt => {
    const plateVal = pickFieldWithAliases(pkt, map.idField, ['placa', 'plate', 'licensePlate', 'veiculo', 'vehiclePlate']);
    const trackerVal = pickFieldWithAliases(pkt, map.trackerIdField, ['idRastreador', 'trackerId', 'imei', 'deviceId', 'device', 'serial']);
    const latRaw = pickFieldWithAliases(pkt, map.latField, ['lat', 'latitude', 'y']);
    const lngRaw = pickFieldWithAliases(pkt, map.lngField, ['lng', 'lon', 'longitude', 'x']);
    const speedRaw = pickFieldWithAliases(pkt, map.speedField, ['velocidade', 'velocidadeKmh', 'speed', 'vel']);
    const addrRaw = pickFieldWithAliases(pkt, map.addressField, ['endereco', 'enderecoAprox', 'address', 'location', 'localizacao', 'rua']);
    const ignRaw = pickFieldWithAliases(pkt, map.ignitionField, ['ignicao', 'ignition', 'acc', 'engineOn']);
    const tempRaw = pickFieldWithAliases(pkt, map.tempField, ['temperatura', 'temperaturaC', 'temp', 'temperature']);
    const sigRaw = pkt.sinalStatus || pkt.signal;

    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (Number.isNaN(lat) || Number.isNaN(lng)) return;

    const hit = findUnitForPacket(plateVal, trackerVal);
    if (!hit) return;

    const speed = Number(speedRaw || 0);
    const prevTel = ensureUnitTelemetry(hit.unit, hit.kind);
    const newTel = {
      ...prevTel,
      initialized: true,
      lat,
      lng,
      velocidadeKmh: Number.isNaN(speed) ? 0 : speed,
      ignicao: ignRaw !== undefined ? Boolean(ignRaw === true || ignRaw === 1 || String(ignRaw).toLowerCase() === 'on' || String(ignRaw).toLowerCase() === 'true') : speed > 1,
      enderecoAprox: addrRaw ? String(addrRaw) : `GPS ${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      temperaturaC: tempRaw !== undefined && tempRaw !== '' && !Number.isNaN(Number(tempRaw)) ? Number(tempRaw) : prevTel.temperaturaC,
      fonte: 'api',
      provedor: sourceLabel,
      atualizadoEm: new Date().toISOString()
    };
    hit.unit.telemetria = newTel;

    if (cfg.sincronizarLocalAtual && hit.unit.status === 'em_viagem' && addrRaw) {
      hit.unit.localAtual = String(addrRaw);
    }
    if (cfg.sincronizarGrSinal) {
      hit.unit.gr = normalizeVehicleGr(hit.unit.gr, hit.unit, hit.kind);
      if (['ok', 'alerta', 'sem_sinal'].includes(sigRaw)) {
        hit.unit.gr.sinalStatus = sigRaw;
      } else {
        hit.unit.gr.sinalStatus = 'ok';
      }
    }

    // Propagar se for Cavalo acoplado a Carreta
    if (hit.kind === 'cavalo') {
      const linkedV = getActiveVehicleForCavalo(hit.unit.id);
      if (linkedV) {
        linkedV.telemetria = clone(newTel);
        if (cfg.sincronizarLocalAtual && linkedV.status === 'em_viagem' && addrRaw) {
          linkedV.localAtual = String(addrRaw);
        }
      }
    } else if (hit.kind === 'veiculo' && hit.unit.cavaloId) {
      const cav = getCavaloById(hit.unit.cavaloId);
      if (cav) cav.telemetria = clone(newTel);
    }
    matched++;
  });

  cfg.ultimoSyncEm = new Date().toISOString();
  cfg.ultimoSyncStatus = 'ok';
  cfg.ultimoSyncMsg = `${sourceLabel}: ${matched}/${list.length} veículo(s) atualizado(s)`;
  return { total: list.length, matched };
}

function buildSampleTelemetryJson() {
  const units = getTrackedFleetUnits().slice(0, 3);
  const sample = units.map((u, idx) => ({
    placa: u.placa,
    idRastreador: u.idRastreador || `GPS-00${idx + 1}`,
    lat: Number((u.telemetria.lat + 0.08).toFixed(5)),
    lng: Number((u.telemetria.lng + 0.05).toFixed(5)),
    velocidade: u.emMovimento ? 76 : 0,
    ignicao: u.emMovimento,
    endereco: `Teste Conexão ${idx + 1} • KM ${112 + idx * 14}`,
    temperatura: u.tipoBau === 'Baú Frigorífico' ? -19.5 : undefined
  }));
  return JSON.stringify({ positions: sample }, null, 2);
}

function toggleTrackerAuthFields(val) {
  const wrap = document.getElementById('f-trk-token-wrap');
  const hWrap = document.getElementById('f-trk-header-wrap');
  if (wrap) wrap.classList.toggle('hidden', val === 'sem_chave');
  if (hWrap) hWrap.classList.toggle('hidden', val !== 'header');
}

function saveTrackerConnectorConfig(silent = false) {
  if (!requireSectorAccess('mapa', 'configurar conector de rastreamento')) return false;
  const cfg = getRastreamentoConfig();
  cfg.modo = document.getElementById('f-trk-modo')?.value || cfg.modo;
  cfg.provedor = (document.getElementById('f-trk-provedor')?.value || '').trim() || 'Conexão Teste Gerente';
  cfg.endpointUrl = (document.getElementById('f-trk-url')?.value || '').trim();
  cfg.httpMethod = document.getElementById('f-trk-method')?.value || 'GET';
  cfg.authTipo = document.getElementById('f-trk-auth')?.value || 'sem_chave';
  cfg.authHeaderNome = (document.getElementById('f-trk-header')?.value || '').trim() || 'Authorization';
  cfg.authToken = (document.getElementById('f-trk-token')?.value || '').trim();
  cfg.usarProxyLocal = Boolean(document.getElementById('f-trk-proxy')?.checked);
  cfg.intervaloSeg = Number(document.getElementById('f-trk-interval')?.value ?? 15);
  cfg.sincronizarLocalAtual = Boolean(document.getElementById('f-trk-sync-loc')?.checked);
  cfg.sincronizarGrSinal = Boolean(document.getElementById('f-trk-sync-gr')?.checked);
  cfg.simuladorAtivo = cfg.modo === 'simulador';

  cfg.mapeamentoCampos = {
    rootPath: (document.getElementById('f-trk-map-root')?.value || '').trim(),
    idField: (document.getElementById('f-trk-map-id')?.value || '').trim() || 'placa',
    trackerIdField: (document.getElementById('f-trk-map-tracker')?.value || '').trim() || 'idRastreador',
    latField: (document.getElementById('f-trk-map-lat')?.value || '').trim() || 'lat',
    lngField: (document.getElementById('f-trk-map-lng')?.value || '').trim() || 'lng',
    speedField: (document.getElementById('f-trk-map-spd')?.value || '').trim() || 'velocidade',
    addressField: (document.getElementById('f-trk-map-addr')?.value || '').trim() || 'endereco',
    ignitionField: (document.getElementById('f-trk-map-ign')?.value || '').trim() || 'ignicao',
    tempField: (document.getElementById('f-trk-map-temp')?.value || '').trim() || 'temperatura'
  };
  if (document.getElementById('f-trk-gmaps-key')) {
    saveGoogleMapsConfig(true);
  }
  saveState();
  if (!silent) {
    renderAll();
    showToast('Configuração do Conector de Rastreamento salva!');
  }
  return true;
}

async function testAndSyncTrackerApi(silent = false) {
  if (document.getElementById('f-trk-url')) {
    saveTrackerConnectorConfig(true);
  }
  const cfg = getRastreamentoConfig();
  if (!cfg.endpointUrl) {
    if (!silent) showToast('Informe a URL / conexão de testes liberada pelo gerente antes de testar.');
    return { ok: false, error: 'URL vazia' };
  }

  const reqHeaders = {};
  if (cfg.authTipo === 'bearer' && cfg.authToken) {
    reqHeaders['Authorization'] = `Bearer ${cfg.authToken}`;
  } else if (cfg.authTipo === 'header' && cfg.authToken) {
    reqHeaders[cfg.authHeaderNome || 'X-API-Key'] = cfg.authToken;
  }

  try {
    let payload = null;
    let statusCode = 200;
    let latencyMs = 0;

    if (cfg.usarProxyLocal && window.location.protocol !== 'file:') {
      const res = await fetch('/api/telemetry-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cfg.endpointUrl, method: cfg.httpMethod, headers: reqHeaders })
      });
      const proxyRes = await res.json();
      statusCode = proxyRes.statusCode || res.status;
      latencyMs = proxyRes.latencyMs || 0;
      if (!proxyRes.ok) throw new Error(proxyRes.error || `HTTP ${statusCode}`);
      payload = proxyRes.parsed ?? JSON.parse(proxyRes.rawText || '{}');
    } else {
      const t0 = performance.now();
      const res = await fetch(cfg.endpointUrl, { method: cfg.httpMethod, headers: reqHeaders });
      latencyMs = Math.round(performance.now() - t0);
      statusCode = res.status;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      payload = await res.json();
    }

    const records = extractTelemetryArray(payload, cfg.mapeamentoCampos?.rootPath);
    const applied = applyExternalTelemetryRecords(records, cfg.provedor || 'API Teste');
    cfg.ultimoSyncStatus = 'ok';
    cfg.ultimoSyncMsg = `HTTP ${statusCode} (${latencyMs}ms) • ${applied.matched}/${applied.total} veículo(s) vinculados`;
    cfg.ultimoPayloadPreview = JSON.stringify(payload, null, 2).slice(0, 1800);
    saveState();
    if (!silent) {
      renderAll();
      showToast(cfg.ultimoSyncMsg);
    } else {
      refreshMapaDomWithoutFlicker();
    }
    return { ok: true, statusCode, latencyMs, ...applied };
  } catch (err) {
    cfg.ultimoSyncEm = new Date().toISOString();
    cfg.ultimoSyncStatus = 'erro';
    cfg.ultimoSyncMsg = `Falha na conexão: ${err.message || err}`;
    cfg.ultimoPayloadPreview = String(err.stack || err.message || err);
    saveState();
    if (!silent) {
      renderAll();
      showToast(cfg.ultimoSyncMsg);
    }
    return { ok: false, error: err.message || String(err) };
  }
}

async function pullLocalWebhookTelemetry(silent = false) {
  const cfg = getRastreamentoConfig();
  if (window.location.protocol === 'file:') {
    if (!silent) showToast('Inicie pelo server.ps1 (http://localhost:8080) para ler o Webhook /api/telemetry.');
    return { ok: false };
  }
  try {
    const res = await fetch('/api/telemetry', { cache: 'no-store' });
    const data = await res.json();
    const records = extractTelemetryArray(data?.payload ?? data, cfg.mapeamentoCampos?.rootPath);
    const applied = applyExternalTelemetryRecords(records, 'Webhook Local');
    cfg.ultimoPayloadPreview = JSON.stringify(data, null, 2).slice(0, 1800);
    saveState();
    if (!silent) {
      renderAll();
      showToast(`Webhook lido: ${applied.matched}/${applied.total} veículo(s) atualizado(s).`);
    }
    return { ok: true, ...applied };
  } catch (err) {
    if (!silent) showToast(`Erro ao consultar /api/telemetry: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

function applyPastedTelemetryJson() {
  if (!requireSectorAccess('mapa', 'aplicar JSON de telemetria de teste')) return;
  const raw = (document.getElementById('f-trk-test-json')?.value || '').trim();
  const cfg = getRastreamentoConfig();
  try {
    const parsed = JSON.parse(raw);
    const records = extractTelemetryArray(parsed, cfg.mapeamentoCampos?.rootPath);
    const applied = applyExternalTelemetryRecords(records, 'Teste JSON Manual');
    cfg.ultimoPayloadPreview = JSON.stringify(parsed, null, 2).slice(0, 1800);
    saveState();
    renderAll();
    showToast(`JSON aplicado! ${applied.matched}/${applied.total} placa(s) atualizada(s) no Mapa.`);
  } catch (e) {
    alert(`JSON inválido: ${e.message}`);
  }
}

function renderMapaIntegracao() {
  const cfg = getRastreamentoConfig();
  const sampleJson = buildSampleTelemetryJson();
  const webhookUrl = window.location.protocol !== 'file:'
    ? `${window.location.origin}/api/telemetry`
    : 'http://localhost:8080/api/telemetry';
  const hasGmapsKey = Boolean((cfg.googleMapsApiKey || '').trim());
  const originHint = window.location.protocol !== 'file:' && window.location.origin
    ? `${window.location.origin}/*`
    : 'https://yaghohudson.github.io/*';

  return `
    <div class="admin-shell">
      <section class="data-table-card" style="padding:18px; display:flex; flex-direction:column; gap:12px; margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap;">
          <div>
            <h2 class="admin-card-title">Google Maps (Mapa Real, Satélite, Street View &amp; Trânsito ao Vivo)</h2>
            <p class="admin-card-subtitle">Conecte sua Google Maps JavaScript API Key para ativar o Google Maps oficial no Mapa ao Vivo (fallback gratuito automático se ficar sem chave)</p>
          </div>
          <span class="badge ${hasGmapsKey ? 'badge-green' : 'badge-gray'}">
            ${hasGmapsKey ? 'Google Maps Conectado' : 'Sem Chave (Usando Esri/CARTO)'}
          </span>
        </div>

        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label" for="f-trk-gmaps-key">Google Maps API Key</label>
            <input class="form-input" id="f-trk-gmaps-key" value="${escapeHtml(cfg.googleMapsApiKey || '')}" placeholder="Cole sua chave (ex: AIzaSy...)" autocomplete="off" />
          </div>
          <div class="form-field">
            <label class="form-label" for="f-trk-gmaps-provider">Estilo Padrão no Mapa Real</label>
            <select class="form-select" id="f-trk-gmaps-provider">
              ${Object.entries(MAPA_TILE_PROVIDERS).map(([k, info]) =>
                `<option value="${k}" ${cfg.mapaTileProvider === k ? 'selected' : ''}>${escapeHtml(info.label)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div class="admin-subbox" style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
          <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; cursor:pointer;">
            <input type="checkbox" id="f-trk-gmaps-traffic" ${cfg.googleMapsTraffic !== false ? 'checked' : ''} />
            <span>Exibir camada de <strong>Trânsito ao Vivo</strong> (TrafficLayer) no Google Maps</span>
          </label>
          <span style="font-size:11.5px; color:var(--text-muted);">
            Google Cloud: ative <strong>Maps JavaScript API</strong> e libere <code>${escapeHtml(originHint)}</code> nas restrições HTTP
          </span>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" onclick="saveGoogleMapsConfig()">Salvar Google Maps</button>
          <button type="button" class="btn btn-blue" onclick="openGoogleMapsPainel()">Abrir Google Maps no Painel</button>
        </div>
      </section>

      <div class="mapa-integracao-grid">
        <section class="data-table-card" style="padding:18px; display:flex; flex-direction:column; gap:12px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
            <div>
              <h2 class="admin-card-title">Conector de Rastreamento (Conexão do Gerente)</h2>
              <p class="admin-card-subtitle">Pronto para conexão pré-autorizada sem chave, Token Bearer ou Webhook Push local</p>
            </div>
            <span class="badge ${cfg.ultimoSyncStatus === 'erro' ? 'badge-red' : (cfg.modo === 'simulador' ? 'badge-purple' : 'badge-green')}">
              ${cfg.modo === 'simulador' ? 'Simulador' : (cfg.ultimoSyncStatus === 'erro' ? 'Erro Conexão' : 'API Ativa')}
            </span>
          </div>

          <div class="form-row-2">
            <div class="form-field">
              <label class="form-label" for="f-trk-modo">Modo de Operação</label>
              <select class="form-select" id="f-trk-modo">
                <option value="simulador" ${cfg.modo === 'simulador' ? 'selected' : ''}>Simulador GPS (Rotas Automáticas)</option>
                <option value="conexao_teste" ${cfg.modo === 'conexao_teste' ? 'selected' : ''}>Conexão de Testes / API Externa</option>
                <option value="webhook_local" ${cfg.modo === 'webhook_local' ? 'selected' : ''}>Webhook Push (/api/telemetry)</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="f-trk-provedor">Provedor / Integração</label>
              <select class="form-select" id="f-trk-provedor">
                ${['Conexão Teste Gerente (Auto-detect)', 'Sascar', 'Omnilink', 'Autotrac', 'Sighra', 'Positron / Zatix', 'API REST JSON Genérica'].map(p =>
                  `<option value="${escapeHtml(p)}" ${cfg.provedor === p ? 'selected' : ''}>${escapeHtml(p)}</option>`
                ).join('')}
              </select>
            </div>
          </div>

          <div class="form-row-2">
            <div class="form-field">
              <label class="form-label" for="f-trk-url">URL da Conexão de Testes</label>
              <input class="form-input" id="f-trk-url" value="${escapeHtml(cfg.endpointUrl)}" placeholder="Ex: https://sandbox.rastreadora.com.br/positions" />
            </div>
            <div class="form-field">
              <label class="form-label" for="f-trk-method">Método HTTP &amp; Intervalo</label>
              <div style="display:flex; gap:6px;">
                <select class="form-select" id="f-trk-method" style="width:105px;">
                  <option value="GET" ${cfg.httpMethod === 'GET' ? 'selected' : ''}>GET</option>
                  <option value="POST" ${cfg.httpMethod === 'POST' ? 'selected' : ''}>POST</option>
                </select>
                <select class="form-select" id="f-trk-interval">
                  <option value="0" ${cfg.intervaloSeg === 0 ? 'selected' : ''}>Manual</option>
                  <option value="10" ${cfg.intervaloSeg === 10 ? 'selected' : ''}>A cada 10s</option>
                  <option value="15" ${cfg.intervaloSeg === 15 ? 'selected' : ''}>A cada 15s</option>
                  <option value="30" ${cfg.intervaloSeg === 30 ? 'selected' : ''}>A cada 30s</option>
                  <option value="60" ${cfg.intervaloSeg === 60 ? 'selected' : ''}>A cada 60s</option>
                </select>
              </div>
            </div>
          </div>

          <div class="form-row-2">
            <div class="form-field">
              <label class="form-label" for="f-trk-auth">Autenticação</label>
              <select class="form-select" id="f-trk-auth" onchange="toggleTrackerAuthFields(this.value)">
                <option value="sem_chave" ${cfg.authTipo === 'sem_chave' ? 'selected' : ''}>Conexão Direta / Sem Chave (Teste Gerente)</option>
                <option value="bearer" ${cfg.authTipo === 'bearer' ? 'selected' : ''}>Bearer Token</option>
                <option value="header" ${cfg.authTipo === 'header' ? 'selected' : ''}>Header Personalizado</option>
              </select>
            </div>
            <div class="form-field ${cfg.authTipo === 'sem_chave' ? 'hidden' : ''}" id="f-trk-token-wrap">
              <label class="form-label" for="f-trk-token">Token / Chave</label>
              <input class="form-input" id="f-trk-token" value="${escapeHtml(cfg.authToken)}" placeholder="Cole aqui se necessário" />
            </div>
          </div>

          <div class="form-field ${cfg.authTipo === 'header' ? '' : 'hidden'}" id="f-trk-header-wrap">
            <label class="form-label" for="f-trk-header">Nome do Header</label>
            <input class="form-input" id="f-trk-header" value="${escapeHtml(cfg.authHeaderNome)}" placeholder="Ex: X-API-Key" />
          </div>

          <div class="admin-subbox" style="display:flex; flex-direction:column; gap:7px;">
            <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; cursor:pointer;">
              <input type="checkbox" id="f-trk-proxy" ${cfg.usarProxyLocal ? 'checked' : ''} />
              <span><strong>Usar Proxy Local (<code>/api/telemetry-proxy</code>)</strong> — evita bloqueio de CORS no navegador</span>
            </label>
            <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; cursor:pointer;">
              <input type="checkbox" id="f-trk-sync-loc" ${cfg.sincronizarLocalAtual ? 'checked' : ''} />
              <span>Atualizar localização atual da frota em viagem automaticamente pelo GPS</span>
            </label>
            <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; cursor:pointer;">
              <input type="checkbox" id="f-trk-sync-gr" ${cfg.sincronizarGrSinal ? 'checked' : ''} />
              <span>Atualizar status de sinal do veículo na Ficha GR</span>
            </label>
          </div>

          <details class="admin-subbox">
            <summary style="cursor:pointer; font-weight:700; font-size:12px; color:var(--text-muted);">Mapeamento de Campos JSON (Opcional — já detecta automático)</summary>
            <div class="form-row-2" style="margin-top:10px;">
              <div class="form-field"><label class="form-label">Lista Raiz (ex: data.positions)</label><input class="form-input" id="f-trk-map-root" value="${escapeHtml(cfg.mapeamentoCampos.rootPath)}" /></div>
              <div class="form-field"><label class="form-label">Campo Placa</label><input class="form-input" id="f-trk-map-id" value="${escapeHtml(cfg.mapeamentoCampos.idField)}" /></div>
              <div class="form-field"><label class="form-label">Campo ID Rastreador</label><input class="form-input" id="f-trk-map-tracker" value="${escapeHtml(cfg.mapeamentoCampos.trackerIdField)}" /></div>
              <div class="form-field"><label class="form-label">Latitude / Longitude</label><div style="display:flex;gap:6px;"><input class="form-input" id="f-trk-map-lat" value="${escapeHtml(cfg.mapeamentoCampos.latField)}" /><input class="form-input" id="f-trk-map-lng" value="${escapeHtml(cfg.mapeamentoCampos.lngField)}" /></div></div>
              <div class="form-field"><label class="form-label">Velocidade / Ignição</label><div style="display:flex;gap:6px;"><input class="form-input" id="f-trk-map-spd" value="${escapeHtml(cfg.mapeamentoCampos.speedField)}" /><input class="form-input" id="f-trk-map-ign" value="${escapeHtml(cfg.mapeamentoCampos.ignitionField)}" /></div></div>
              <div class="form-field"><label class="form-label">Endereço / Temp.</label><div style="display:flex;gap:6px;"><input class="form-input" id="f-trk-map-addr" value="${escapeHtml(cfg.mapeamentoCampos.addressField)}" /><input class="form-input" id="f-trk-map-temp" value="${escapeHtml(cfg.mapeamentoCampos.tempField)}" /></div></div>
            </div>
          </details>

          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" onclick="saveTrackerConnectorConfig()">Salvar Conector</button>
            <button type="button" class="btn btn-green" onclick="testAndSyncTrackerApi()">Testar Conexão &amp; Sincronizar</button>
            <button type="button" class="btn btn-outline" onclick="pullLocalWebhookTelemetry()">Ler Webhook Local</button>
          </div>
        </section>

        <section class="data-table-card" style="padding:18px; display:flex; flex-direction:column; gap:12px;">
          <div>
            <h2 class="admin-card-title">Console de Testes &amp; Webhook Local</h2>
            <p class="admin-card-subtitle">Endpoint Push pronto para o gerente enviar pacotes JSON: <code>${escapeHtml(webhookUrl)}</code></p>
          </div>

          <div class="alert-info" style="font-size:12px;">
            <strong>Status atual:</strong> ${escapeHtml(cfg.ultimoSyncMsg || 'Pronto para testar')}<br/>
            <span>O sistema cruza automaticamente pela <strong>Placa</strong> (ex: ${escapeHtml(getTrackedFleetUnits()[0]?.placa || 'CAR-2001')}) ou pelo <strong>ID do Rastreador</strong> da Ficha GR.</span>
          </div>

          <div class="form-field">
            <label class="form-label" for="f-trk-test-json">Simular / Testar Payload JSON Real (Edite ou clique em Aplicar)</label>
            <textarea class="form-textarea" id="f-trk-test-json" rows="7" style="font-family:monospace;font-size:11.5px;">${escapeHtml(sampleJson)}</textarea>
          </div>

          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-blue" onclick="applyPastedTelemetryJson()">Aplicar JSON de Teste no Mapa</button>
            <button type="button" class="btn btn-outline" onclick="stepTelemetrySimulation(true)">Simular Movimento (+1 Passo)</button>
          </div>

          <div>
            <div class="form-label" style="margin-bottom:5px;">Última Resposta / Log da API</div>
            <pre class="mapa-console-pre">${escapeHtml(cfg.ultimoPayloadPreview || '// Aguardando primeira consulta ao endpoint de testes ou payload JSON...')}</pre>
          </div>
        </section>
      </div>
    </div>
  `;
}

let __lastApiPollAtMs = 0;

function tickTelemetryAutoLoop() {
  const cfg = getRastreamentoConfig();
  if (!getLoggedUser()) return;
  if (cfg.modo === 'simulador' && cfg.simuladorAtivo && !activeModal) {
    stepTelemetrySimulation(false);
    return;
  }
  if ((cfg.modo === 'conexao_teste' || cfg.modo === 'webhook_local') && cfg.intervaloSeg > 0 && !activeModal) {
    const now = Date.now();
    if (now - __lastApiPollAtMs >= cfg.intervaloSeg * 1000) {
      __lastApiPollAtMs = now;
      if (cfg.modo === 'conexao_teste' && cfg.endpointUrl) {
        testAndSyncTrackerApi(true);
      } else if (cfg.modo === 'webhook_local') {
        pullLocalWebhookTelemetry(true);
      }
    }
  }
}

// Render Admin Empresarial (Estilo Kanbany: Abas, Tabelas Pearl Glass, Empresa e Permissões)
function renderAdminEmpresarial() {
  const emp = getCurrentEmpresa();
  const logged = getLoggedUser();
  const activeTab = subpanelFilter === 'empresas' && isMaster()
    ? 'empresas'
    : (['empresa', 'permissoes'].includes(subpanelFilter) ? subpanelFilter : 'logins');

  if (activeTab === 'empresas' && isMaster()) {
    const empresas = platformState.empresas.filter(e => {
      if (!searchTerm) return true;
      return [e.nome, e.cnpj].filter(Boolean).join(' ').toLowerCase().includes(searchTerm);
    });

    return `
      <div class="admin-shell">
        <div class="admin-subbox admin-summary-bar">
          <div class="admin-summary-meta">
            <span><strong>${platformState.empresas.length}</strong> ${platformState.empresas.length === 1 ? 'empresa cadastrada' : 'empresas cadastradas'}</span>
            <span>•</span>
            <span>Painel operando em: <strong>${escapeHtml(emp?.nome || 'Nenhuma')}</strong></span>
          </div>
          <button class="btn btn-sm btn-outline" onclick="openModal('nova_empresa')">+ Nova Empresa</button>
        </div>

        <div class="data-table-card">
          ${!empresas.length ? '<div class="empty-state">Nenhuma empresa encontrada.</div>' : `
            <div class="data-table-scroll">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Empresa</th>
                    <th>CNPJ</th>
                    <th>Logins</th>
                    <th>Frota</th>
                    <th>Status</th>
                    <th style="text-align:right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  ${empresas.map(e => {
                    const usersCount = platformState.usuarios.filter(u => u.empresaId === e.id).length;
                    const vehiclesCount = e.dados?.veiculosCarga?.length || 0;
                    const driversCount = e.dados?.motoristas?.length || 0;
                    const isCurrent = emp && emp.id === e.id;
                    return `
                      <tr>
                        <td>
                          <div class="admin-user-cell">
                            <div class="icon-tile ${isCurrent ? '' : 'green'}">${icon('box', 15)}</div>
                            <div>
                              <div class="admin-user-name">${escapeHtml(e.nome)}</div>
                              <div class="admin-user-sub">${isCurrent ? 'Empresa selecionada atualmente' : 'Ambiente isolado'}</div>
                            </div>
                          </div>
                        </td>
                        <td style="color:#64748b">${e.cnpj ? escapeHtml(e.cnpj) : 'Não informado'}</td>
                        <td><strong>${usersCount}</strong> logins</td>
                        <td style="color:var(--text-muted)">${vehiclesCount} equip. • ${driversCount} mot.</td>
                        <td><span class="badge ${isCurrent ? 'badge-blue' : 'badge-green'}">${isCurrent ? 'Em uso' : 'Ativa'}</span></td>
                        <td style="text-align:right">
                          <div class="admin-table-actions">
                            ${!isCurrent
                              ? `<button class="btn btn-sm btn-blue" onclick="enterCompanyAsMaster('${e.id}')">Acessar Painel</button>`
                              : `<span class="meta-pill">Operando aqui</span>`}
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    `;
  }

  if (activeTab === 'empresa') {
    const empUsers = platformState.usuarios.filter(u => u.empresaId === emp?.id);
    const vehiclesCount = emp?.dados?.veiculosCarga?.length || 0;
    const driversCount = emp?.dados?.motoristas?.length || 0;
    const cavalosCount = emp?.dados?.cavalos?.length || 0;
    const roleLabel = getRoleInfo(logged?.perfil).label;

    return `
      <div class="admin-shell">
        <div class="admin-company-grid">
          <section class="data-table-card">
            <div class="admin-card-header">
              <div>
                <h2 class="admin-card-title">Dados da Empresa</h2>
                <p class="admin-card-subtitle">Identificação exibida no painel lateral e relatórios desta operação</p>
              </div>
              <span class="badge badge-blue">${isMaster() ? 'Empresa Ativa' : 'Sua Empresa'}</span>
            </div>

            <div class="admin-stats-grid">
              <div class="admin-stat-chip">
                <div class="admin-stat-val">${empUsers.length}</div>
                <div class="admin-stat-lbl">Logins</div>
              </div>
              <div class="admin-stat-chip">
                <div class="admin-stat-val">${vehiclesCount}</div>
                <div class="admin-stat-lbl">Equipamentos</div>
              </div>
              <div class="admin-stat-chip">
                <div class="admin-stat-val">${driversCount}</div>
                <div class="admin-stat-lbl">Motoristas</div>
              </div>
              <div class="admin-stat-chip">
                <div class="admin-stat-val">${cavalosCount}</div>
                <div class="admin-stat-lbl">Cavalos</div>
              </div>
            </div>

            <div class="admin-form-stack">
              <div class="form-field">
                <label class="form-label" for="admin-emp-nome">Nome da Empresa</label>
                <input id="admin-emp-nome" class="form-input" type="text" value="${escapeHtml(emp?.nome || '')}" placeholder="Ex: Transportadora Modelo" />
              </div>
              <div class="form-field">
                <label class="form-label" for="admin-emp-cnpj">CNPJ</label>
                <input id="admin-emp-cnpj" class="form-input" type="text" value="${escapeHtml(emp?.cnpj || '')}" placeholder="00.000.000/0000-00" maxlength="18" oninput="maskCnpjInput(this)" />
              </div>
              <div class="admin-form-footer">
                <button class="btn btn-primary" onclick="saveCurrentEmpresaInfo()">Salvar Alterações</button>
              </div>
            </div>
          </section>

          <section class="data-table-card" style="display:flex; flex-direction:column; gap:14px;">
            <div class="admin-card-header" style="margin-bottom:0;">
              <div>
                <h2 class="admin-card-title">Ambiente e Segurança</h2>
                <p class="admin-card-subtitle">Sessão atual e ferramentas de inicialização rápida</p>
              </div>
            </div>

            <div class="admin-subbox admin-subbox-indigo">
              <div style="font-weight:700; margin-bottom:6px;">Sessão Conectada</div>
              <div style="font-size:12.5px; color:var(--text-muted); display:flex; flex-direction:column; gap:4px;">
                <div>Usuário: <strong>${escapeHtml(logged?.nome || 'Usuário')}</strong> (<span style="color:var(--text-muted)">@${escapeHtml(logged?.login || '')}</span>)</div>
                <div>Perfil: <span class="badge badge-blue">${roleLabel}</span></div>
                <div>Empresa em operação: <strong>${escapeHtml(emp?.nome || '')}</strong></div>
              </div>
            </div>

            <div class="admin-subbox admin-subbox-amber">
              <div style="font-weight:700; color:#92400e; margin-bottom:4px;">Dados Operacionais</div>
              <p style="font-size:12.5px; color:#78350f; margin-bottom:12px;">
                Zere todos os cadastros atuais ou recarregue exemplos de teste em <strong>${escapeHtml(emp?.nome || '')}</strong>.
              </p>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button class="btn btn-outline" onclick="clearCompanyCadastros()">Zerar Cadastros</button>
                <button class="btn btn-outline" onclick="resetCompanyDemoData()">Restaurar Dados Teste</button>
              </div>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  if (activeTab === 'permissoes') {
    return `
      <div class="admin-shell">
        <div class="data-table-card">
          <div class="admin-card-header">
            <div>
              <h2 class="admin-card-title">Matriz de Permissões do FrotaControl</h2>
              <p class="admin-card-subtitle">Controle o que cada perfil pode visualizar e executar no painel operacional e administrativo</p>
            </div>
          </div>

          <div class="admin-perms-grid">
            ${Object.values(ROLE_CONFIG).map(role => `
              <div class="admin-subbox admin-perm-card">
                <div><span class="badge ${role.badge}">${escapeHtml(role.label)}</span></div>
                <div class="admin-perm-desc">${escapeHtml(role.desc)}</div>
                <ul class="admin-perm-list">
                  ${role.perms.map(p => `<li><span class="admin-perm-dot"></span>${escapeHtml(p)}</li>`).join('')}
                </ul>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  const allScopedUsers = platformState.usuarios.filter(u => isMaster() || u.empresaId === emp?.id);
  const ativosCount = allScopedUsers.filter(u => u.ativo !== false).length;
  const users = allScopedUsers.filter(u => {
    if (!searchTerm) return true;
    const uEmp = platformState.empresas.find(e => e.id === u.empresaId);
    return [u.nome, u.login, u.perfil, uEmp?.nome].filter(Boolean).join(' ').toLowerCase().includes(searchTerm);
  });

  const cloudInvitePanelHtml = isCloudActive() ? `
    <div class="admin-subbox" style="margin-bottom:12px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
      <div>
        <div style="font-size:12px; color:var(--text-muted); font-weight:600;">Código de Convite da Empresa (FrotaControl &amp; Kanbany)</div>
        <div style="font-size:16px; font-weight:800; letter-spacing:0.08em; margin-top:2px;">${escapeHtml(emp?.codigo_convite || '—')}</div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="btn btn-sm btn-outline" onclick="copyCloudInviteCode()">Copiar Código</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="copyCloudInviteLink()">Copiar Link</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="regenerateCloudInviteCode()">Gerar Novo</button>
      </div>
    </div>
    ${(cloudSession?.convites || []).length ? `
      <div class="admin-subbox" style="margin-bottom:12px;">
        <div style="font-weight:700; font-size:12px; margin-bottom:6px;">Convites Pendentes (${cloudSession.convites.length})</div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          ${cloudSession.convites.map(cv => `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px;">
              <span><strong>${escapeHtml(cv.email)}</strong> (${escapeHtml(cv.nome || 'Sem nome')}) • <span class="badge ${getRoleInfo(cv.frota_perfil || 'operador').badge}">${escapeHtml(getRoleInfo(cv.frota_perfil || 'operador').label)}</span></span>
              <button type="button" class="btn btn-sm btn-danger-outline" onclick="revokeCloudInvite('${cv.id}')">Remover</button>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}
  ` : '';

  return `
    <div class="admin-shell">
      ${cloudInvitePanelHtml}
      <div class="admin-subbox admin-summary-bar">
        <div class="admin-summary-meta">
          <span><strong>${ativosCount}</strong> ${ativosCount === 1 ? 'ativo' : 'ativos'} de <strong>${allScopedUsers.length}</strong> logins</span>
          <span>•</span>
          <span>Empresa atual: <strong>${escapeHtml(emp?.nome || 'Empresa')}</strong></span>
        </div>
        <button class="btn btn-sm btn-primary" onclick="openModal('novo_login')">${isCloudActive() ? '+ Convidar Usuário' : '+ Novo Login'}</button>
      </div>

      <div class="data-table-card">
        ${!users.length ? '<div class="empty-state">Nenhum login encontrado para o filtro aplicado.</div>' : `
          <div class="data-table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Usuário</th>
                  ${isMaster() ? '<th>Empresa</th>' : ''}
                  <th>Perfil</th>
                  <th>Status</th>
                  <th style="text-align:right">Ações</th>
                </tr>
              </thead>
              <tbody>
                ${users.map(u => {
                  const uEmp = platformState.empresas.find(e => e.id === u.empresaId);
                  const isSelf = logged && logged.id === u.id;
                  const rInfo = getRoleInfo(u.perfil);
                  const roleLabel = rInfo.label;
                  const roleBadge = rInfo.badge;

                  return `
                    <tr>
                      <td>
                        <div class="admin-user-cell">
                          <div class="icon-tile ${u.ativo === false ? 'amber' : ''}">${icon('user', 15)}</div>
                          <div>
                            <div class="admin-user-name">${escapeHtml(u.nome)}</div>
                            <div class="admin-user-sub">@${escapeHtml(u.login)}</div>
                          </div>
                        </div>
                      </td>
                      ${isMaster() ? `<td style="color:var(--text-muted)">${escapeHtml(uEmp?.nome || 'Empresa')}</td>` : ''}
                      <td><span class="badge ${roleBadge}">${roleLabel}</span></td>
                      <td><span class="badge ${u.ativo === false ? 'badge-red' : 'badge-green'}">${u.ativo === false ? 'Bloqueado' : 'Ativo'}</span></td>
                      <td style="text-align:right">
                        <div class="admin-table-actions">
                          <button class="btn btn-sm btn-outline" onclick="openModal('editar_login', '${u.id}')">Editar / Senha</button>
                          ${isSelf ? `<span class="meta-pill">(Você - Atual)</span>` : `
                            <button class="btn btn-sm btn-outline" onclick="toggleUserAtivo('${u.id}')">${u.ativo === false ? 'Ativar' : 'Bloquear'}</button>
                            <button class="btn btn-sm btn-danger-outline" onclick="deleteUser('${u.id}')">${icon('trash', 12)} Excluir</button>
                          `}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    </div>
  `;
}

function maskCnpjInput(input) {
  let v = (input.value || '').replace(/\D/g, '').slice(0, 14);
  if (v.length > 12) {
    v = v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2}).*/, '$1.$2.$3/$4-$5');
  } else if (v.length > 8) {
    v = v.replace(/^(\d{2})(\d{3})(\d{3})(\d{0,4}).*/, '$1.$2.$3/$4');
  } else if (v.length > 5) {
    v = v.replace(/^(\d{2})(\d{3})(\d{0,3}).*/, '$1.$2.$3');
  } else if (v.length > 2) {
    v = v.replace(/^(\d{2})(\d{0,3}).*/, '$1.$2');
  }
  input.value = v;
}

async function saveCurrentEmpresaInfo() {
  const emp = getCurrentEmpresa();
  if (!emp) return;
  const nomeInput = document.getElementById('admin-emp-nome');
  const cnpjInput = document.getElementById('admin-emp-cnpj');
  const nome = (nomeInput?.value || '').trim();
  const cnpj = (cnpjInput?.value || '').trim();

  if (!nome) {
    showToast('Informe o nome da empresa.');
    nomeInput?.focus();
    return;
  }

  emp.nome = nome;
  emp.cnpj = cnpj;
  if (isCloudActive() && fcSbClient) {
    const { error } = await fcSbClient.from('empresas').update({ nome, cnpj }).eq('id', emp.id);
    if (error) { alert(error.message); return; }
    cloudSession.empresa.nome = nome;
    cloudSession.empresa.cnpj = cnpj;
    renderAll();
    showToast('Dados da empresa atualizados na nuvem!');
    return;
  }
  saveState();
  renderAll();
  showToast('Dados da empresa atualizados.');
}

async function toggleUserAtivo(userId) {
  const u = platformState.usuarios.find(x => x.id === userId);
  if (!u) return;
  const novoAtivo = u.ativo === false;
  if (isCloudActive() && fcSbClient) {
    const { error } = await fcSbClient.rpc('atualizar_perfil_frota_membro', {
      p_perfil_id: userId,
      p_frota_perfil: u.perfil || 'operador',
      p_ativo: novoAtivo
    });
    if (error) { alert(error.message); return; }
    await loadCloudCompanyData({ quiet: true });
    showToast(`Usuário ${u.nome} ${novoAtivo ? 'ativado' : 'bloqueado'}.`);
    return;
  }
  u.ativo = novoAtivo;
  saveState();
  renderAll();
  showToast(`Login @${u.login} ${u.ativo ? 'ativado' : 'bloqueado'}.`);
}

async function deleteUser(userId) {
  const u = platformState.usuarios.find(x => x.id === userId);
  if (!u) return;
  if (!confirm(`Deseja realmente excluir o acesso de ${u.nome} (${u.login})?`)) return;
  if (isCloudActive() && fcSbClient) {
    const { error } = await fcSbClient.rpc('remover_membro_empresa', { p_perfil_id: userId });
    if (error) { alert(error.message); return; }
    await loadCloudCompanyData({ quiet: true });
    showToast(`Membro ${u.nome} removido da empresa.`);
    return;
  }
  platformState.usuarios = platformState.usuarios.filter(x => x.id !== userId);
  saveState();
  renderAll();
  showToast(`Login @${u.login} excluído.`);
}

// Exclusão de Cadastros (Motorista, Veículo/Carreta/Truck, Cavalo)
function deleteMotorista(id) {
  const m = getMotoristaById(id);
  if (!m) return;
  const linked = getActiveVehicleForMotorista(id);
  if (linked && linked.status !== 'vazia') {
    alert(`Não é possível excluir o motorista "${m.nome}" pois ele está vinculado a uma operação ativa no veículo ${linked.placa} (${linked.status === 'em_viagem' ? 'Em Viagem' : 'Carregado'}).\n\nConclua a viagem ou realize a descarga antes de excluir.`);
    return;
  }
  if (!confirm(`Deseja realmente excluir o cadastro do motorista "${m.nome}" (CNH ${m.cnh})?\n\nEsta ação removerá o motorista do sistema.`)) return;

  detachDriverFromOtherUnits(id);
  state.motoristas = state.motoristas.filter(x => x.id !== id);
  recordHistorico({ tipo: 'cadastro', acao: 'Motorista Excluído', motorista: m.nome, obs: `Cadastro CNH ${m.cnh} removido` });
  saveState();
  if (activeModal && activeModal.type === 'editar_motorista' && activeModal.targetId === id) closeModal();
  renderAll();
  showToast(`Motorista "${m.nome}" excluído com sucesso.`);
}

function deleteVehicle(id) {
  const v = getVehicleById(id);
  if (!v) return;
  if (v.status !== 'vazia') {
    alert(`Não é possível excluir ${v.categoria} ${v.placa} pois está com status "${getStatusLabel(v.status)}".\n\nDescarregue ou finalize a viagem antes de remover o cadastro.`);
    return;
  }
  if (!confirm(`Deseja realmente excluir o cadastro de ${v.categoria} ${v.placa}?\n\nEsta ação removerá o veículo do pátio e do sistema.`)) return;

  const b2 = getBitremB2(v);
  if (b2) b2.bitremParId = null;
  state.veiculosCarga.forEach(item => { if (item.bitremParId === id) item.bitremParId = null; });

  state.veiculosCarga = state.veiculosCarga.filter(x => x.id !== id);
  recordHistorico({ tipo: 'cadastro', acao: `${v.categoria} Excluído(a)`, veiculo: `${v.categoria} ${v.placa}`, obs: `Modelo ${v.subtipo || ''} removido do pátio` });
  saveState();
  if (activeModal && (activeModal.type === 'editar_veiculo' || activeModal.type === 'mudar_local') && activeModal.targetId === id) closeModal();
  renderAll();
  showToast(`${v.categoria} ${v.placa} excluído(a) com sucesso.`);
}

function deleteCavalo(id) {
  const c = getCavaloById(id);
  if (!c) return;
  const linked = getActiveVehicleForCavalo(id);
  if (linked) {
    alert(`Não é possível excluir o Cavalo ${c.placa} pois ele está engatado à carreta ${linked.placa} (${getStatusLabel(linked.status)}).\n\nDesengate a carreta antes de excluir o cavalo.`);
    return;
  }
  if (!confirm(`Deseja realmente excluir o cadastro do Cavalo ${c.placa} (${c.modelo})?\n\nEsta ação removerá o cavalo do sistema.`)) return;

  state.cavalos = state.cavalos.filter(x => x.id !== id);
  recordHistorico({ tipo: 'cadastro', acao: 'Cavalo Excluído', veiculo: `Cavalo ${c.placa}`, obs: `Modelo ${c.modelo || ''} (${c.especificacao || 'Convencional'}) removido` });
  saveState();
  if (activeModal && activeModal.type === 'editar_cavalo' && activeModal.targetId === id) closeModal();
  renderAll();
  showToast(`Cavalo ${c.placa} excluído com sucesso.`);
}

// Ações Rápidas nos Sub-painéis

function returnFromAdmin() {
  if (lastActiveModule === 'manutencao') {
    enterModule('manutencao');
  } else if (lastActiveModule === 'gr') {
    enterModule('gr');
  } else if (lastActiveModule === 'frota') {
    enterModule('frota');
  } else {
    enterModule('home');
  }
}

function toggleCavaloManutencao(id) {
  const c = getCavaloById(id);
  if (!c) return;
  if (c.status === 'manutencao') {
    openModal('concluir_manutencao', `cavalo:${id}`);
  } else {
    if (getActiveVehicleForCavalo(id)) {
      alert(`O cavalo ${c.placa} está engatado em um conjunto. Desengate antes de enviar para manutenção.`);
      return;
    }
    openModal('enviar_manutencao', `cavalo:${id}`);
  }
}

function toggleVeiculoManutencao(id) {
  const v = getVehicleById(id);
  if (!v || v.status !== 'vazia') return;
  if (v.manutencao) {
    openModal('concluir_manutencao', `veiculo:${id}`);
  } else {
    openModal('enviar_manutencao', `veiculo:${id}`);
  }
}

// Modais & Regras de Negócio
function buildCavaloSelect(selectedId = '', required = false, excludeCargaId = '') {
  const livres = state.cavalos.filter(c => {
    const eff = getEffectiveCavaloStatus(c);
    return eff === 'disponivel' || c.id === selectedId;
  });
  const placeholder = required ? 'Selecione o cavalo...' : 'Sem cavalo no momento (parada no pátio)';
  return `
    <option value="">${placeholder}</option>
    ${livres.map(c => {
      const kTag = getKanbanyDemandTagForPlate(c.placa, excludeCargaId);
      return `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.placa)} — ${escapeHtml(c.modelo)} (${escapeHtml(c.especificacao || 'Convencional')})${escapeHtml(kTag)}</option>`;
    }).join('')}
  `;
}

function getCnhRestrictionReason(motorista, vehicleOrCategory) {
  if (!motorista) return '';
  const isVehicleObj = typeof vehicleOrCategory === 'object' && vehicleOrCategory !== null;
  const categoria = isVehicleObj ? vehicleOrCategory.categoria : vehicleOrCategory;
  if (isVehicleObj && isBitremAcoplado(vehicleOrCategory) && motorista.cnh !== 'EE') {
    return 'Bloqueado p/ Bitrem (exige CNH EE)';
  }
  if (categoria === 'Carreta' && !['E', 'EE'].includes(motorista.cnh)) {
    return 'Bloqueado p/ Carreta (exige CNH E/EE)';
  }
  if (categoria === 'Cavalo' && !['D', 'E', 'EE'].includes(motorista.cnh)) {
    return 'Bloqueado p/ Cavalo (exige CNH D/E/EE)';
  }
  if (motorista.cnh === 'B' && categoria && categoria !== 'Fiorino') {
    return 'CNH B permite apenas Fiorino';
  }
  return '';
}

function validateDriverCnhOrAlert(motId, checkVehicle) {
  if (!motId) return true;
  const motObj = getMotoristaById(motId);
  if (!motObj) return true;
  const reason = getCnhRestrictionReason(motObj, checkVehicle);
  if (!reason) return true;
  alert(`Trava de CNH (${motObj.nome} • CNH ${motObj.cnh}): ${reason}.`);
  return false;
}

function syncCavaloAndDriverOnAssign(vehicle, cavaloId, motId) {
  if (motId) detachDriverFromOtherUnits(motId, vehicle.id);
  if (cavaloId) {
    const cav = getCavaloById(cavaloId);
    if (cav) cav.motoristaId = null;
  }
}

function canDriverOperateVehicle(motorista, vehicleOrCategory) {
  return !getCnhRestrictionReason(motorista, vehicleOrCategory);
}

function buildMotoristaSelect(selectedId = '', vehicleOrCategory = 'Truck', required = false, excludeCargaId = '') {
  const disponiveis = state.motoristas.filter(m => {
    const eff = getEffectiveMotoristaStatus(m);
    return eff === 'disponivel' || m.id === selectedId;
  });
  const ausentes = state.motoristas.filter(m => {
    if (m.id === selectedId) return false;
    const eff = getEffectiveMotoristaStatus(m);
    return eff === 'folga' || eff === 'ferias';
  });
  const placeholder = required ? 'Selecione o motorista...' : 'Selecionar motorista (opcional)';
  return `
    <option value="">${placeholder}</option>
    ${disponiveis.map(m => {
      const reason = getCnhRestrictionReason(m, vehicleOrCategory);
      const allowed = !reason;
      const lockMsg = allowed ? '' : ` — ${reason}`;
      const kTag = getKanbanyDemandTagForDriver(m.nome, excludeCargaId);
      return `<option value="${m.id}" ${m.id === selectedId ? 'selected' : ''} ${!allowed ? 'disabled' : ''}>${escapeHtml(m.nome)} (CNH ${escapeHtml(m.cnh)})${lockMsg}${escapeHtml(kTag)}</option>`;
    }).join('')}
    ${ausentes.length ? `
      <optgroup label="Em Folga / Férias (requer Solicitação Especial aprovada pela Gestão)">
        ${ausentes.map(m => {
          const eff = getEffectiveMotoristaStatus(m);
          const lbl = eff === 'ferias' ? 'Em Férias' : 'Em Folga';
          return `<option value="${m.id}" disabled>${escapeHtml(m.nome)} (CNH ${escapeHtml(m.cnh)}) — ${lbl} (Solicitação Especial)</option>`;
        }).join('')}
      </optgroup>
    ` : ''}
  `;
}

function onBitremB2SelectChange(b1Id) {
  const b1 = getVehicleById(b1Id);
  const b2Select = document.getElementById('f-bitrem-b2-id');
  const motSelect = document.getElementById('f-motorista-id');
  if (!b1 || !motSelect) return;

  const virtualVehicle = { ...b1, bitremParId: b2Select?.value || null };
  const prev = motSelect.value;
  motSelect.innerHTML = buildMotoristaSelect(prev, virtualVehicle, motSelect.required);
  const prevMot = prev ? getMotoristaById(prev) : null;
  if (prevMot && !canDriverOperateVehicle(prevMot, virtualVehicle)) {
    motSelect.value = '';
  }
}

function toggleCarretaOptionsInModal(cat) {
  const wrap = document.getElementById('bitrem-pos-wrap');
  if (wrap) wrap.classList.toggle('hidden', cat !== 'Carreta');
}

function toggleCavaloFieldForVehicle(vId) {
  const v = getVehicleById(vId);
  const wrap = document.getElementById('cavalo-select-wrap');
  if (wrap) wrap.classList.toggle('hidden', !v || v.categoria !== 'Carreta');

  const b2Wrap = document.getElementById('bitrem-b2-wrap');
  if (b2Wrap) {
    const showB2 = Boolean(v && v.categoria === 'Carreta' && v.bitremPosicao === 'B1');
    b2Wrap.classList.toggle('hidden', !showB2);
    const b2Sel = document.getElementById('f-bitrem-b2-id');
    if (b2Sel) {
      const b2List = getAvailableB2List(v?.bitremParId || '');
      b2Sel.innerHTML = `<option value="">Não engatar B2 (viajar só com B1)</option>` +
        b2List.map(item => `<option value="${item.id}" ${item.id === v?.bitremParId ? 'selected' : ''}>${escapeHtml(item.placa)} — ${escapeHtml(formatCarretaMeta(item))}</option>`).join('');
      b2Sel.setAttribute('onchange', `onBitremB2SelectChange('${vId}')`);
    }
  }

  const motSelect = document.getElementById('f-motorista-id');
  if (motSelect && v) {
    const prev = motSelect.value;
    motSelect.innerHTML = buildMotoristaSelect(prev, v, false);
    const prevMot = prev ? getMotoristaById(prev) : null;
    if (prevMot && !canDriverOperateVehicle(prevMot, v)) {
      motSelect.value = '';
    }
  }
  refreshModalKanbanyConflictAlert();
}

function toggleMotorizadoLocalField(tipo) {
  const wrap = document.getElementById('motorizado-local-wrap');
  const input = document.getElementById('f-local-motorizado');
  if (wrap && input) {
    const needsLocal = tipo !== 'Cavalo';
    wrap.classList.toggle('hidden', !needsLocal);
    input.required = needsLocal;
  }
  const bauWrap = document.getElementById('motorizado-bau-wrap');
  if (bauWrap) bauWrap.classList.toggle('hidden', tipo === 'Cavalo');
  const especWrap = document.getElementById('cavalo-espec-wrap');
  if (especWrap) especWrap.classList.toggle('hidden', tipo !== 'Cavalo');
  const prepWrap = document.getElementById('cavalo-prep-wrap');
  if (prepWrap) {
    const espec = document.getElementById('f-cavalo-espec')?.value || 'Convencional';
    prepWrap.classList.toggle('hidden', tipo !== 'Cavalo' || espec !== 'Preparado');
  }
}

function toggleCavaloPrepField(espec) {
  const prepWrap = document.getElementById('cavalo-prep-wrap');
  if (!prepWrap) return;
  prepWrap.classList.toggle('hidden', espec !== 'Preparado');
}

function togglePrepPresetCheckbox(cb) {
  const input = document.getElementById('f-cavalo-detalhes');
  if (!input) return;
  const items = parsePreparadoList(input.value);
  const val = cb.value;
  const existsIdx = items.findIndex(x => x.toLowerCase() === val.toLowerCase());
  if (cb.checked && existsIdx === -1) {
    items.push(val);
  } else if (!cb.checked && existsIdx !== -1) {
    items.splice(existsIdx, 1);
  }
  input.value = items.join(', ');
}

function renderPreparadoFormBlock(especificacao = 'Convencional', detalhes = '') {
  const currentItems = parsePreparadoList(detalhes).map(x => x.toLowerCase());
  return `
    <div class="form-field ${especificacao === 'Preparado' ? '' : 'hidden'}" id="cavalo-prep-wrap">
      <label class="form-label">Especificações do Preparado (exibido ao clicar na tag)</label>
      <div class="prep-chips-grid">
        ${PREPARADO_PRESETS.map(preset => {
          const checked = currentItems.includes(preset.toLowerCase()) ? 'checked' : '';
          return `<label class="prep-chip-toggle"><input type="checkbox" value="${escapeHtml(preset)}" ${checked} onchange="togglePrepPresetCheckbox(this)" /> ${escapeHtml(preset)}</label>`;
        }).join('')}
      </div>
      <input class="form-input" id="f-cavalo-detalhes" value="${escapeHtml(detalhes || '')}" placeholder="Ex: Câmeras 360°, Estribo, Escada, Sensor..." style="margin-top:4px;" />
    </div>
  `;
}

function toggleGrTechPresetCheckbox(cb) {
  const input = document.getElementById('f-grv-tecnologias');
  if (!input) return;
  const items = parsePreparadoList(input.value);
  const val = cb.value;
  const existsIdx = items.findIndex(x => x.toLowerCase() === val.toLowerCase());
  if (cb.checked && existsIdx === -1) {
    items.push(val);
  } else if (!cb.checked && existsIdx !== -1) {
    items.splice(existsIdx, 1);
  }
  input.value = items.join(', ');
}

function renderGrTechFormBlock(selectedList = []) {
  const currentLower = (selectedList || []).map(x => String(x).toLowerCase());
  return `
    <div class="form-field">
      <label class="form-label">Tecnologias de Risco &amp; Segurança</label>
      <div class="prep-chips-grid">
        ${GR_TECHNOLOGIES_PRESETS.map(preset => {
          const checked = currentLower.includes(preset.toLowerCase()) ? 'checked' : '';
          return `<label class="prep-chip-toggle"><input type="checkbox" value="${escapeHtml(preset)}" ${checked} onchange="toggleGrTechPresetCheckbox(this)" /> ${escapeHtml(preset)}</label>`;
        }).join('')}
      </div>
      <input class="form-input" id="f-grv-tecnologias" value="${escapeHtml((selectedList || []).join(', '))}" placeholder="Tecnologias instaladas (separadas por vírgula)..." style="margin-top:4px;" />
    </div>
  `;
}

function renderAgendaSectionHtml(m) {
  const items = getSortedCompromissos(m);
  return `
    <div class="agenda-section" id="agenda-section-box">
      <div class="form-label">Compromissos Agendados (${items.length})</div>
      <div class="agenda-list">
        ${items.length ? items.map(cp => `
          <div class="agenda-item">
            <span><strong>${cp.data ? formatDateBR(cp.data) + ' — ' : ''}</strong>${escapeHtml(cp.descricao)}</span>
            <button type="button" class="btn-remove-sm" onclick="removeAgendaItem('${m.id}', '${cp.id}')" title="Remover compromisso">Remover</button>
          </div>
        `).join('') : '<div class="info-row-muted">Nenhum compromisso agendado.</div>'}
      </div>
      <div class="form-row-2" style="margin-top:4px;">
        <div class="form-field">
          <label class="form-label">Data</label>
          <input class="form-input" type="date" id="f-new-comp-data" />
        </div>
        <div class="form-field">
          <label class="form-label">Descrição (Ex: Exame, CNH)</label>
          <input class="form-input" id="f-new-comp-desc" placeholder="Ex: Exame médico 09:00" />
        </div>
      </div>
      <div>
        <button type="button" class="btn btn-sm btn-blue" onclick="addAgendaItem('${m.id}')">+ Adicionar à Agenda</button>
      </div>
    </div>
  `;
}

function addAgendaItem(motoristaId) {
  const m = getMotoristaById(motoristaId);
  if (!m) return;
  const dataEl = document.getElementById('f-new-comp-data');
  const descEl = document.getElementById('f-new-comp-desc');
  const data = dataEl?.value || '';
  const desc = descEl?.value.trim() || '';
  if (!desc) {
    alert('Informe a descrição do compromisso.');
    descEl?.focus();
    return;
  }
  if (!Array.isArray(m.compromissos)) m.compromissos = [];
  m.compromissos.push({ id: genId('cp'), data, descricao: desc });
  saveState();
  renderAll();
  const box = document.getElementById('agenda-section-box');
  if (box) box.outerHTML = renderAgendaSectionHtml(m);
  showToast('Compromisso adicionado à agenda!');
}

function removeAgendaItem(motoristaId, compId) {
  const m = getMotoristaById(motoristaId);
  if (!m || !Array.isArray(m.compromissos)) return;
  m.compromissos = m.compromissos.filter(c => c.id !== compId);
  saveState();
  renderAll();
  const box = document.getElementById('agenda-section-box');
  if (box) box.outerHTML = renderAgendaSectionHtml(m);
  showToast('Compromisso removido.');
}

function getMaintenanceServicesOptionsHtml(unitRef, selectedSvcId = '') {
  const baseOpt = '<option value="">— Compra geral / sem vínculo com serviço específico —</option>';
  if (!unitRef || unitRef === 'estoque:geral') return baseOpt;
  const { kind, id } = parseUnitRef(unitRef);
  const unit = getFleetUnit(kind, id);
  const wf = getMaintenanceWorkflowTarget(unit, kind);
  const svcs = normalizeMaintenanceServices(wf?.target?.servicos || []);
  return baseOpt + svcs.map(s => `<option value="${s.id}" ${s.id === selectedSvcId ? 'selected' : ''}>${escapeHtml(s.descricao)}${s.aprovado ? ' (Já aprovado)' : ''}</option>`).join('');
}

function onSolicitarCompraUnitChange(selectEl) {
  const ref = selectEl?.value || '';
  const svcEl = document.getElementById('f-cmp-serv');
  if (svcEl) svcEl.innerHTML = getMaintenanceServicesOptionsHtml(ref);
  const urgEl = document.getElementById('f-cmp-urg');
  if (urgEl && ref && ref !== 'estoque:geral') {
    const { kind, id } = parseUnitRef(ref);
    const unit = getFleetUnit(kind, id);
    urgEl.value = getUnitInMaintenance(unit, kind) ? 'parado' : 'normal';
  }
}

function onAprovarCompraSupplierChange(cmpId, selectEl) {
  const c = getCompraById(cmpId);
  if (!c) return;
  const val = selectEl?.value || '';
  const valEl = document.getElementById('f-cmpa-val');
  const prevEl = document.getElementById('f-cmpa-prev');
  const customEl = document.getElementById('f-cmpa-forn-custom');

  if (val.startsWith('cot:')) {
    const cotId = val.slice(4);
    const q = (c.cotacoes || []).find(x => x.id === cotId);
    if (q) {
      if (valEl) valEl.value = getCotacaoTotal(q, c.quantidade).toFixed(2);
      if (prevEl) prevEl.value = ymdFromNow(q.prazoDias || 2);
      if (customEl) customEl.value = '';
    }
  } else if (val.startsWith('forn:')) {
    const f = getFornecedorById(val.slice(5));
    if (f && prevEl) prevEl.value = ymdFromNow(f.prazoPadraoDias || 2);
  }
}

function openModal(type, targetId = '') {
  activeModal = { type, targetId };
  const backdrop = document.getElementById('modal-backdrop');
  backdrop.querySelector('.modal-card')?.classList.remove('modal-wide');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const footerEl = document.getElementById('modal-footer');
  const setFooter = (submitLabel, submitCls = 'btn-primary', extraBtn = '') => {
    footerEl.innerHTML = `<button type="button" class="btn btn-outline" onclick="closeModal()">Cancelar</button>${extraBtn}<button type="submit" class="btn ${submitCls}">${submitLabel}</button>`;
  };

  if (type === 'carregar' || type === 'carregar_rapido') {
    const vazias = state.veiculosCarga.filter(v => v.status === 'vazia' && !v.manutencao && !getParentB1ForB2(v.id));
    if (type === 'carregar_rapido' && !vazias.length) {
      showToast('Não há nenhum veículo vazio disponível para carregar.');
      activeModal = null;
      return;
    }
    const v = type === 'carregar' ? getVehicleById(targetId) : vazias[0];
    if (!v) { activeModal = null; return; }
    titleEl.textContent = type === 'carregar' ? `Carregar ${v.categoria} ${v.placa}` : 'Carregar Veículo Vazio';

    bodyEl.innerHTML = `
      <div class="alert-danger hidden" id="f-kanbany-conflict-alert"></div>
      ${type === 'carregar_rapido' ? `
        <div class="form-field">
          <label class="form-label">Veículo a Carregar *</label>
          <select class="form-select" id="f-veiculo-id" onchange="toggleCavaloFieldForVehicle(this.value)" required>
            ${vazias.map(item => `<option value="${item.id}">${escapeHtml(item.categoria)} ${escapeHtml(item.placa)} — ${escapeHtml(item.localAtual)}${escapeHtml(getKanbanyDemandTagForPlate(item.placa))}</option>`).join('')}
          </select>
        </div>
      ` : ''}
      <div class="form-field">
        <label class="form-label">Identificação da Carga (NF, Produto, Cliente) *</label>
        <input class="form-input" id="f-identificacao" placeholder="Ex: NF 46120 • 24 Paletes Alimentos" required />
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Volume / Cubagem *</label>
          <input class="form-input" id="f-volume" placeholder="Ex: 42 m³ ou 24 paletes" required />
        </div>
        <div class="form-field">
          <label class="form-label">Peso (opcional)</label>
          <input class="form-input" id="f-peso" placeholder="Ex: 18.000 kg" />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label">Destino previsto</label>
        <input class="form-input" id="f-destino" placeholder="Ex: CD Campinas / Filial Sul" />
      </div>
      <div class="form-field ${v.categoria !== 'Carreta' ? 'hidden' : ''}" id="cavalo-select-wrap">
        <label class="form-label">Engatar Cavalo (Carreta)</label>
        <select class="form-select" id="f-cavalo-id" onchange="refreshModalKanbanyConflictAlert()">${buildCavaloSelect(v.cavaloId || '')}</select>
      </div>
      <div class="form-field ${!(v.categoria === 'Carreta' && v.bitremPosicao === 'B1') ? 'hidden' : ''}" id="bitrem-b2-wrap">
        <label class="form-label">Engatar Bitrem B2 (opcional — exige motorista CNH EE)</label>
        <select class="form-select" id="f-bitrem-b2-id" onchange="onBitremB2SelectChange('${v.id}'); refreshModalKanbanyConflictAlert()">
          <option value="">Não engatar B2 (viajar só com B1)</option>
          ${getAvailableB2List(v.bitremParId || '').map(item => `<option value="${item.id}" ${v.bitremParId === item.id ? 'selected' : ''}>${escapeHtml(item.placa)} — ${escapeHtml(formatCarretaMeta(item))}${escapeHtml(getKanbanyDemandTagForPlate(item.placa))}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label class="form-label">Motorista ${v.categoria === 'Carreta' ? '(CNH E p/ Carreta • CNH EE p/ Bitrem B1+B2)' : ''}</label>
        <select class="form-select" id="f-motorista-id" onchange="refreshModalKanbanyConflictAlert()">${buildMotoristaSelect(v.motoristaId || '', v, false)}</select>
      </div>
      <div class="form-field">
        <label class="form-label">Status após carregar</label>
        <select class="form-select" id="f-status-pos">
          <option value="carregada">Carregada no Pátio (aguardando saída)</option>
          <option value="em_viagem">Já sair Em Viagem</option>
        </select>
      </div>
    `;
    setFooter('Confirmar Carregamento', 'btn-green');
  } else if (type === 'descarregar') {
    const v = getVehicleById(targetId);
    if (!v) { activeModal = null; return; }
    titleEl.textContent = `Descarregar ${v.categoria} ${v.placa}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Carga atual: <strong>${escapeHtml(v.carga?.identificacao)}</strong> (${escapeHtml(v.carga?.volume)}).<br/>
        Ao confirmar a descarga, o veículo volta para <strong>Vazia</strong> no local informado abaixo.
      </div>
      <div class="form-field">
        <label class="form-label">Local onde descarregou (Obrigatório) *</label>
        <input class="form-input" id="f-local-descarga" placeholder="Ex: CD Campinas - Doca 04" value="${escapeHtml(v.carga?.destino || '')}" required />
      </div>
      ${v.cavaloId || v.motoristaId ? `
        <div class="form-field">
          <label class="form-label">Após descarregar:</label>
          <select class="form-select" id="f-liberar-conjunto">
            <option value="liberar">Liberar motorista e cavalo (ficam disponíveis)</option>
            <option value="manter">Manter cavalo/motorista vinculados ao veículo vazio</option>
          </select>
        </div>
      ` : ''}
    `;
    setFooter('Confirmar Descarga', 'btn-blue');
  } else if (type === 'retornar_patio') {
    const v = getVehicleById(targetId);
    if (!v) { activeModal = null; return; }
    titleEl.textContent = `Deixar Carregada no Pátio — ${v.categoria} ${v.placa}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Carga atual: <strong>${escapeHtml(v.carga?.identificacao)}</strong> (${escapeHtml(v.carga?.volume)}).<br/>
        Não descarregou no cliente? O veículo volta para a coluna <strong>Carregadas</strong> mantendo a carga.
      </div>
      <div class="form-field">
        <label class="form-label">Local onde ficou carregada *</label>
        <input class="form-input" id="f-local-patio" placeholder="Ex: Pátio Central - Vaga 05 ou Pátio Cliente" value="Pátio Central" required />
      </div>
      <div class="form-field">
        <label class="form-label">Motivo / Observação (opcional)</label>
        <input class="form-input" id="f-retorno-obs" placeholder="Ex: Cliente fechado / Aguardando reagendamento" />
      </div>
      ${v.cavaloId || v.motoristaId ? `
        <div class="form-field">
          <label class="form-label">Cavalo e Motorista:</label>
          <select class="form-select" id="f-liberar-retorno">
            <option value="liberar">Liberar motorista e cavalo (ficam disponíveis)</option>
            <option value="manter">Manter vinculados ao veículo carregado</option>
          </select>
        </div>
      ` : ''}
    `;
    setFooter('Confirmar Carregada no Pátio', 'btn-blue');
  } else if (type === 'mudar_local') {
    const v = getVehicleById(targetId);
    if (!v) { activeModal = null; return; }
    titleEl.textContent = `Atualizar Local — ${v.categoria} ${v.placa}`;
    bodyEl.innerHTML = `
      <div class="form-field">
        <label class="form-label">Local onde está vazia *</label>
        <input class="form-input" id="f-novo-local" value="${escapeHtml(v.localAtual)}" placeholder="Ex: Pátio Central - Doca 02" required />
      </div>
    `;
    setFooter('Salvar Local');
  } else if (type === 'engatar_b2') {
    const b1 = getVehicleById(targetId);
    if (!b1) { activeModal = null; return; }
    const b2List = getAvailableB2List(b1.bitremParId || '');
    titleEl.textContent = `Engatar Bitrem B2 em ${b1.placa} (B1)`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Ao acoplar <strong>B1 + B2</strong>, o conjunto passa a exigir motorista com <strong>CNH EE</strong>.
      </div>
      <div class="form-field">
        <label class="form-label">Selecionar Carreta B2 disponível *</label>
        <select class="form-select" id="f-bitrem-b2-id" required>
          <option value="">Selecione uma B2...</option>
          ${b2List.map(item => `<option value="${item.id}">${escapeHtml(item.placa)} — ${escapeHtml(item.localAtual)}</option>`).join('')}
        </select>
      </div>
    `;
    setFooter('Acoplar B2');
  } else if (type === 'iniciar_viagem') {
    const v = getVehicleById(targetId);
    if (!v) { activeModal = null; return; }
    const ownCargaId = v.carga?.kanbanyCargaId || '';
    titleEl.textContent = `Iniciar Viagem — ${v.categoria} ${v.placa}`;
    bodyEl.innerHTML = `
      <div class="alert-danger hidden" id="f-kanbany-conflict-alert"></div>
      <div class="alert-info">
        Carga: <strong>${escapeHtml(v.carga?.identificacao)}</strong> • Volume: <strong>${escapeHtml(v.carga?.volume)}</strong>
      </div>
      ${v.categoria === 'Carreta' ? `
        <div class="form-field">
          <label class="form-label">Cavalo Mecânico *</label>
          <select class="form-select" id="f-cavalo-id" onchange="refreshModalKanbanyConflictAlert()" required>
            ${buildCavaloSelect(v.cavaloId || '', true, ownCargaId)}
          </select>
        </div>
      ` : ''}
      ${v.categoria === 'Carreta' && v.bitremPosicao === 'B1' ? `
        <div class="form-field">
          <label class="form-label">Bitrem B2 acoplada (opcional — exige CNH EE)</label>
          <select class="form-select" id="f-bitrem-b2-id" onchange="onBitremB2SelectChange('${v.id}'); refreshModalKanbanyConflictAlert()">
            <option value="">Viajar só com B1 (aceita CNH E ou EE)</option>
            ${getAvailableB2List(v.bitremParId || '').map(item => `<option value="${item.id}" ${v.bitremParId === item.id ? 'selected' : ''}>${escapeHtml(item.placa)} — ${escapeHtml(formatCarretaMeta(item))}${escapeHtml(getKanbanyDemandTagForPlate(item.placa, ownCargaId))}</option>`).join('')}
          </select>
        </div>
      ` : ''}
      <div class="form-field">
        <label class="form-label">Motorista * ${v.categoria === 'Carreta' ? '(CNH E p/ Carreta • CNH EE p/ Bitrem B1+B2)' : ''}</label>
        <select class="form-select" id="f-motorista-id" onchange="refreshModalKanbanyConflictAlert()" required>
          ${buildMotoristaSelect(v.motoristaId || '', v, true, ownCargaId)}
        </select>
      </div>
      <div class="form-field">
        <label class="form-label">Destino da viagem *</label>
        <input class="form-input" id="f-destino" value="${escapeHtml(v.carga?.destino || '')}" placeholder="Ex: CD Curitiba" required />
      </div>
    `;
    setFooter('Colocar Em Viagem', 'btn-purple');
  } else if (type === 'novo_veiculo' || type === 'novo_carreta') {
    const isCarretaOnly = type === 'novo_carreta';
    titleEl.textContent = isCarretaOnly ? 'Cadastrar Nova Carreta' : 'Cadastrar Veículo de Carga';
    bodyEl.innerHTML = `
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Categoria *</label>
          <select class="form-select" id="f-categoria" ${isCarretaOnly ? 'disabled' : ''} onchange="toggleCarretaOptionsInModal(this.value)" required>
            <option value="Carreta" selected>Carreta</option>
            ${!isCarretaOnly ? '<option value="Truck">Truck</option><option value="3/4">3/4</option><option value="Fiorino">Fiorino</option>' : ''}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Placa *</label>
          <input class="form-input" id="f-placa" placeholder="Ex: ABC-1234" required />
        </div>
      </div>
      <div class="form-row-2" id="carreta-options-wrap">
        <div class="form-field">
          <label class="form-label">Tipo de Baú *</label>
          <select class="form-select" id="f-tipo-bau">
            <option value="Baú Convencional">Baú Convencional</option>
            <option value="Baú Frigorífico">Baú Frigorífico</option>
            <option value="Baú Blindado">Baú Blindado</option>
          </select>
        </div>
        <div class="form-field" id="bitrem-pos-wrap">
          <label class="form-label">Configuração (Bitrem?)</label>
          <select class="form-select" id="f-bitrem-pos">
            <option value="">Carreta Simples</option>
            <option value="B1">Bitrem B1 (Dianteira)</option>
            <option value="B2">Bitrem B2 (Traseira)</option>
          </select>
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Modelo / Carroceria *</label>
          <input class="form-input" id="f-subtipo" placeholder="Ex: Baú 3 Eixos, Sider, Fiorino Furgão" required />
        </div>
        <div class="form-field">
          <label class="form-label">Vencimento do Doc</label>
          <input class="form-input" type="date" id="f-doc-venc" />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label">Local inicial (Vazia) *</label>
        <input class="form-input" id="f-local" placeholder="Ex: Pátio Central - Doca 01" required />
      </div>
    `;
    setFooter('Cadastrar');
  } else if (type === 'editar_veiculo') {
    const v = getVehicleById(targetId);
    if (!v) { activeModal = null; return; }
    const bauAtual = v.tipoBau || 'Baú Convencional';
    titleEl.textContent = `Editar ${v.categoria} ${v.placa}`;
    bodyEl.innerHTML = `
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Placa *</label>
          <input class="form-input" id="f-placa" value="${escapeHtml(v.placa)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Vencimento do Doc</label>
          <input class="form-input" type="date" id="f-doc-venc" value="${escapeHtml(v.docVencimento || '')}" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Tipo de Baú *</label>
          <select class="form-select" id="f-tipo-bau">
            <option value="Baú Convencional" ${bauAtual === 'Baú Convencional' ? 'selected' : ''}>Baú Convencional</option>
            <option value="Baú Frigorífico" ${bauAtual === 'Baú Frigorífico' ? 'selected' : ''}>Baú Frigorífico</option>
            <option value="Baú Blindado" ${bauAtual === 'Baú Blindado' ? 'selected' : ''}>Baú Blindado</option>
          </select>
        </div>
        ${v.categoria === 'Carreta' ? `
          <div class="form-field">
            <label class="form-label">Configuração (Bitrem?)</label>
            <select class="form-select" id="f-bitrem-pos">
              <option value="" ${!v.bitremPosicao ? 'selected' : ''}>Carreta Simples</option>
              <option value="B1" ${v.bitremPosicao === 'B1' ? 'selected' : ''}>Bitrem B1 (Dianteira)</option>
              <option value="B2" ${v.bitremPosicao === 'B2' ? 'selected' : ''}>Bitrem B2 (Traseira)</option>
            </select>
          </div>
        ` : '<div></div>'}
      </div>
      <div class="form-field">
        <label class="form-label">Modelo / Carroceria *</label>
        <input class="form-input" id="f-subtipo" value="${escapeHtml(v.subtipo)}" required />
      </div>
      <div class="form-field">
        <label class="form-label">Observações</label>
        <textarea class="form-textarea" id="f-obs" rows="2" placeholder="Anotações sobre o veículo ou documento...">${escapeHtml(v.obs || '')}</textarea>
      </div>
    `;
    setFooter('Salvar Alterações', 'btn-primary', `<button type="button" class="btn btn-danger-outline" onclick="deleteVehicle('${v.id}')">${icon('trash', 13)} Excluir ${escapeHtml(v.categoria)}</button>`);
  } else if (type === 'novo_motorista' || type === 'editar_motorista') {
    const isEdit = type === 'editar_motorista';
    const m = isEdit ? getMotoristaById(targetId) : null;
    if (isEdit && !m) { activeModal = null; return; }
    const ultimaFolgaYmd = m?.ultimaFolgaEm ? m.ultimaFolgaEm.slice(0, 10) : ymdFromNow(0);

    titleEl.textContent = isEdit ? `Editar Motorista — ${m.nome}` : 'Cadastrar Motorista';
    bodyEl.innerHTML = `
      <div class="form-field">
        <label class="form-label">Nome completo *</label>
        <input class="form-input" id="f-nome" value="${escapeHtml(m?.nome || '')}" placeholder="Ex: João da Silva" required />
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Categoria CNH *</label>
          <select class="form-select" id="f-cnh">
            <option value="EE" ${m?.cnh === 'EE' ? 'selected' : ''}>EE (Bitrem + Carreta + todos)</option>
            <option value="E" ${m?.cnh === 'E' ? 'selected' : ''}>E (Carreta simples + Truck/3/4/Fiorino)</option>
            <option value="D" ${m?.cnh === 'D' ? 'selected' : ''}>D (Truck / 3/4 / Fiorino / Cavalo solo)</option>
            <option value="C" ${m?.cnh === 'C' ? 'selected' : ''}>C (Truck / 3/4 / Fiorino)</option>
            <option value="B" ${m?.cnh === 'B' ? 'selected' : ''}>B (Fiorino)</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Telefone</label>
          <input class="form-input" id="f-telefone" value="${escapeHtml(m?.telefone || '')}" placeholder="(11) 99999-9999" />
        </div>
      </div>
      ${isEdit ? `
        <div class="form-field">
          <label class="form-label">Data da última folga (calcula dias sem folga)</label>
          <input class="form-input" type="date" id="f-ultima-folga" value="${escapeHtml(ultimaFolgaYmd)}" />
        </div>
        ${renderAgendaSectionHtml(m)}
      ` : `
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">Data do 1º Compromisso (opcional)</label>
            <input class="form-input" type="date" id="f-comp-data" />
          </div>
          <div class="form-field">
            <label class="form-label">Descrição do Compromisso</label>
            <input class="form-input" id="f-comp-desc" placeholder="Ex: Exame médico 09:00" />
          </div>
        </div>
      `}
      <div class="form-field">
        <label class="form-label">Observações</label>
        <textarea class="form-textarea" id="f-obs" rows="2" placeholder="Observações gerais do motorista...">${escapeHtml(m?.obs || '')}</textarea>
      </div>
    `;
    setFooter(isEdit ? 'Salvar Alterações' : 'Cadastrar Motorista', 'btn-primary', isEdit ? `<button type="button" class="btn btn-danger-outline" onclick="deleteMotorista('${m.id}')">${icon('trash', 13)} Excluir Motorista</button>` : '');
  } else if (type === 'atrelar_cavalo') {
    const m = getMotoristaById(targetId);
    if (!m) { activeModal = null; return; }
    if (!validateDriverCnhOrAlert(m.id, 'Cavalo')) { activeModal = null; return; }
    const livres = state.cavalos.filter(c => getEffectiveCavaloStatus(c) === 'disponivel' && !c.motoristaId);
    if (!livres.length) {
      showToast('Não há nenhum cavalo livre disponível para atrelar.');
      activeModal = null;
      return;
    }
    titleEl.textContent = `Atrelar Cavalo — ${m.nome}`;
    bodyEl.innerHTML = `
      <div class="alert-danger hidden" id="f-kanbany-conflict-alert"></div>
      <div class="alert-info">
        Motorista <strong>${escapeHtml(m.nome)}</strong> (CNH ${escapeHtml(m.cnh)}).<br/>
        Selecione o cavalo para atrelar como cavalo solo:
      </div>
      <div class="form-field">
        <label class="form-label">Cavalo Mecânico disponível *</label>
        <select class="form-select" id="f-cavalo-id" onchange="refreshModalKanbanyConflictAlert()" required>
          <option value="">Selecione um cavalo...</option>
          ${livres.map(c => `<option value="${c.id}">${escapeHtml(c.placa)} — ${escapeHtml(c.modelo)} (${escapeHtml(c.especificacao || 'Convencional')})${escapeHtml(getKanbanyDemandTagForPlate(c.placa))}</option>`).join('')}
        </select>
      </div>
    `;
    setFooter('Atrelar Cavalo');
  } else if (type === 'novo_cavalo') {
    titleEl.textContent = 'Cadastrar Cavalo / Motorizado';
    bodyEl.innerHTML = `
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Tipo *</label>
          <select class="form-select" id="f-tipo-motorizado" onchange="toggleMotorizadoLocalField(this.value)" required>
            <option value="Cavalo">Cavalo Mecânico</option>
            <option value="Truck">Truck</option>
            <option value="3/4">3/4</option>
            <option value="Fiorino">Fiorino</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Placa *</label>
          <input class="form-input" id="f-placa" placeholder="Ex: XYZ-1020" required />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Modelo / Carroceria *</label>
          <input class="form-input" id="f-modelo" placeholder="Ex: Scania R450, Baú 8m ou Fiorino Furgão" required />
        </div>
        <div class="form-field" id="cavalo-espec-wrap">
          <label class="form-label">Especificação (se Cavalo)</label>
          <select class="form-select" id="f-cavalo-espec" onchange="toggleCavaloPrepField(this.value)">
            <option value="Convencional">Convencional</option>
            <option value="Preparado">Preparado</option>
            <option value="Blindado">Blindado</option>
          </select>
        </div>
        <div class="form-field hidden" id="motorizado-bau-wrap">
          <label class="form-label">Tipo de Baú *</label>
          <select class="form-select" id="f-tipo-bau-mot">
            <option value="Baú Convencional">Baú Convencional</option>
            <option value="Baú Frigorífico">Baú Frigorífico</option>
            <option value="Baú Blindado">Baú Blindado</option>
          </select>
        </div>
      </div>
      ${renderPreparadoFormBlock('Convencional', '')}
      <div class="form-field">
        <label class="form-label">Vencimento do Doc</label>
        <input class="form-input" type="date" id="f-doc-venc" />
      </div>
      <div class="form-field hidden" id="motorizado-local-wrap">
        <label class="form-label">Local inicial (Vazio no Painel Principal) *</label>
        <input class="form-input" id="f-local-motorizado" placeholder="Ex: Pátio Central - Vaga 03" />
      </div>
    `;
    setFooter('Cadastrar');
  } else if (type === 'editar_cavalo') {
    const c = getCavaloById(targetId);
    if (!c) { activeModal = null; return; }
    titleEl.textContent = `Editar Cavalo ${c.placa}`;
    bodyEl.innerHTML = `
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Placa *</label>
          <input class="form-input" id="f-placa" value="${escapeHtml(c.placa)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Vencimento do Doc</label>
          <input class="form-input" type="date" id="f-doc-venc" value="${escapeHtml(c.docVencimento || '')}" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Modelo *</label>
          <input class="form-input" id="f-modelo" value="${escapeHtml(c.modelo)}" required />
        </div>
        <div class="form-field">
          <label class="form-label">Especificação *</label>
          <select class="form-select" id="f-cavalo-espec" onchange="toggleCavaloPrepField(this.value)">
            <option value="Convencional" ${(c.especificacao || 'Convencional') === 'Convencional' ? 'selected' : ''}>Convencional</option>
            <option value="Preparado" ${c.especificacao === 'Preparado' ? 'selected' : ''}>Preparado</option>
            <option value="Blindado" ${c.especificacao === 'Blindado' ? 'selected' : ''}>Blindado</option>
          </select>
        </div>
      </div>
      ${renderPreparadoFormBlock(c.especificacao || 'Convencional', c.detalhesPreparado || '')}
      <div class="form-field">
        <label class="form-label">Observações</label>
        <textarea class="form-textarea" id="f-obs" rows="2" placeholder="Anotações sobre manutenção ou documento...">${escapeHtml(c.obs || '')}</textarea>
      </div>
    `;
    setFooter('Salvar Alterações', 'btn-primary', `<button type="button" class="btn btn-danger-outline" onclick="deleteCavalo('${c.id}')">${icon('trash', 13)} Excluir Cavalo</button>`);
  } else if (type === 'ver_preparado') {
    const c = getCavaloById(targetId);
    if (!c) { activeModal = null; return; }
    const itens = parsePreparadoList(c.detalhesPreparado);
    titleEl.textContent = `Especificações — Cavalo ${c.placa}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        <strong>Cavalo ${escapeHtml(c.placa)}</strong> • ${escapeHtml(c.modelo)}<br/>
        Configuração: <strong>Preparado</strong>
      </div>
      <div class="form-field">
        <label class="form-label">Itens e Adaptações Instaladas</label>
        ${itens.length
          ? `<div class="prep-detail-chips">${itens.map(item => `<span class="badge badge-blue">${escapeHtml(item)}</span>`).join('')}</div>`
          : `<div class="empty-state" style="padding:16px;">Nenhuma especificação cadastrada ainda para este cavalo.</div>`}
      </div>
      ${c.obs ? `
        <div class="form-field">
          <label class="form-label">Observações</label>
          <div class="obs-alert-box neutral">${escapeHtml(c.obs)}</div>
        </div>
      ` : ''}
    `;
    footerEl.innerHTML = `
      <button type="button" class="btn btn-outline" onclick="closeModal()">Fechar</button>
      <button type="button" class="btn btn-primary" onclick="openModal('editar_cavalo', '${c.id}')">Editar Especificações</button>
    `;
  } else if (type === 'confirmar_folga') {
    const m = getMotoristaById(targetId);
    if (!m) { activeModal = null; return; }
    const indoParaFolga = m.status !== 'folga';
    const logged = getLoggedUser();

    titleEl.textContent = indoParaFolga ? 'Confirmar Folga do Motorista' : 'Confirmar Retorno da Folga';
    bodyEl.innerHTML = `
      <div class="alert-info">
        ${indoParaFolga
          ? `Você deseja realmente colocar o motorista <strong>${escapeHtml(m.nome)}</strong> em <strong>Folga</strong>?`
          : `Você deseja marcar o motorista <strong>${escapeHtml(m.nome)}</strong> como <strong>Disponível</strong>?`
        }
        <div style="margin-top:4px;">Registrado pelo login: <strong>@${escapeHtml(logged?.login || 'operador')}</strong></div>
      </div>
      <div class="form-field">
        <label class="form-label">Observação (opcional)</label>
        <input class="form-input" id="f-folga-obs" placeholder="${indoParaFolga ? 'Ex: Folga combinada até segunda' : 'Ex: Retornou às 08:00'}" />
      </div>
    `;
    setFooter(indoParaFolga ? 'Confirmar Folga' : 'Confirmar Disponível');
  } else if (type === 'confirmar_ferias') {
    const m = getMotoristaById(targetId);
    if (!m) { activeModal = null; return; }
    const indoParaFerias = m.status !== 'ferias';
    const logged = getLoggedUser();

    titleEl.textContent = indoParaFerias ? 'Registrar Férias do Motorista' : 'Confirmar Retorno das Férias';
    bodyEl.innerHTML = `
      <div class="alert-info">
        ${indoParaFerias
          ? `Colocar o motorista <strong>${escapeHtml(m.nome)}</strong> em <strong>Férias</strong>? Ele ficará bloqueado para escalas normais até o retorno ou convocação especial aprovada pela Gestão.`
          : `Encerrar as férias de <strong>${escapeHtml(m.nome)}</strong> e marcá-lo como <strong>Disponível</strong>?`
        }
        <div style="margin-top:4px;">Registrado pelo login: <strong>@${escapeHtml(logged?.login || 'operador')}</strong></div>
      </div>
      ${indoParaFerias ? `
        <div class="form-field">
          <label class="form-label">Previsão de Retorno</label>
          <input class="form-input" type="date" id="f-ferias-fim" value="${ymdFromNow(15)}" />
        </div>
      ` : (m.feriasFimPrevista ? `<div class="info-row-muted">Retorno previsto cadastrado: <strong>${formatDateBR(m.feriasFimPrevista)}</strong></div>` : '')}
      <div class="form-field">
        <label class="form-label">Observação (opcional)</label>
        <input class="form-input" id="f-ferias-obs" placeholder="${indoParaFerias ? 'Ex: Férias anuais 15 dias' : 'Ex: Retornou conforme escala'}" />
      </div>
    `;
    setFooter(indoParaFerias ? 'Confirmar Férias' : 'Encerrar Férias');
  } else if (type === 'nova_solicitacao_especial') {
    if (!canEditSector('frota')) {
      activeModal = null;
      showToast('Seu perfil não permite abrir solicitações operacionais.');
      return;
    }
    const ausentes = state.motoristas.filter(m => ['folga', 'ferias'].includes(getEffectiveMotoristaStatus(m)));
    if (!ausentes.length) {
      titleEl.textContent = 'Nova Solicitação Especial';
      bodyEl.innerHTML = `
        <div class="alert-info">
          Nenhum motorista está em <strong>Folga</strong> ou <strong>Férias</strong> neste momento. Motoristas disponíveis já podem ser escalados diretamente no Painel Principal.
        </div>
      `;
      footerEl.innerHTML = `<button type="button" class="btn btn-outline" onclick="closeModal()">Fechar</button>`;
      return;
    }
    const preSelected = ausentes.find(m => m.id === targetId)?.id || ausentes[0].id;
    const veicOpts = (state.veiculosCarga || []).filter(v => !v.manutencao);

    titleEl.textContent = 'Solicitação Especial — Convocar em Folga / Férias';
    bodyEl.innerHTML = `
      <div class="alert-info">
        Esta solicitação será enviada para <strong>aprovação da Gestão Operacional</strong> antes de liberar o motorista para operação.
      </div>
      <div class="form-field">
        <label class="form-label">Motorista em Folga ou Férias *</label>
        <select class="form-select" id="f-se-motorista-id" required>
          ${ausentes.map(m => {
            const eff = getEffectiveMotoristaStatus(m);
            const tag = eff === 'ferias' ? 'Em Férias' : 'Em Folga';
            return `<option value="${m.id}" ${m.id === preSelected ? 'selected' : ''}>${escapeHtml(m.nome)} (CNH ${escapeHtml(m.cnh)}) — ${tag}</option>`;
          }).join('')}
        </select>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Veículo / Operação (opcional)</label>
          <select class="form-select" id="f-se-veiculo-id">
            <option value="">Definir após aprovação</option>
            ${veicOpts.map(v => `<option value="${v.id}">${escapeHtml(v.categoria)} ${escapeHtml(v.placa)} (${escapeHtml(v.subtipo)})</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Urgência</label>
          <select class="form-select" id="f-se-urgencia">
            <option value="alta">Alta (Imediata)</option>
            <option value="media">Prioritária</option>
            <option value="normal">Normal</option>
          </select>
        </div>
      </div>
      <div class="form-field">
        <label class="form-label">Justificativa Operacional *</label>
        <textarea class="form-textarea" id="f-se-motivo" placeholder="Ex: Embarque urgente cliente Prioridade Zero — titular em manutenção" required></textarea>
      </div>
    `;
    setFooter('Enviar para Gestão');
  } else if (type === 'decidir_solicitacao_especial') {
    if (!canApproveGestao()) {
      activeModal = null;
      showToast('Apenas Gestão Operacional ou Admin pode aprovar ou recusar.');
      return;
    }
    const [decAction, seId] = String(targetId || '').split(':');
    const se = (state.solicitacoesEspeciais || []).find(x => x.id === seId);
    if (!se || se.status !== 'pendente') { activeModal = null; return; }
    const isApprove = decAction === 'aprovar';
    const logged = getLoggedUser();

    titleEl.textContent = isApprove
      ? `Aprovar Convocação Especial (${se.numero})`
      : `Recusar Convocação Especial (${se.numero})`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        <div><strong>Motorista:</strong> ${escapeHtml(se.motoristaNome)} (${se.statusOrigem === 'ferias' ? 'Em Férias' : 'Em Folga'})</div>
        <div><strong>Solicitante:</strong> @${escapeHtml(se.solicitadoPor || 'operador')}${se.veiculoLabel ? ` • <strong>Veículo:</strong> ${escapeHtml(se.veiculoLabel)}` : ''}</div>
        <div style="margin-top:4px;"><strong>Justificativa:</strong> ${escapeHtml(se.motivo)}</div>
        <div style="margin-top:4px;">Decisão registrada por: <strong>@${escapeHtml(logged?.login || 'gestao')}</strong></div>
      </div>
      ${isApprove
        ? '<div class="info-row-muted">Ao aprovar, o período atual de folga/férias será encerrado no histórico do motorista e ele ficará <strong>Disponível</strong> para escala.</div>'
        : '<div class="info-row-muted">Ao recusar, o motorista permanecerá em folga/férias sem alteração.</div>'}
      <div class="form-field">
        <label class="form-label">${isApprove ? 'Observação / Condição da Gestão' : 'Motivo da Recusa *'}</label>
        <textarea class="form-textarea" id="f-se-decisao-obs" placeholder="${isApprove ? 'Ex: Autorizado pagamento de hora extra / compensação posterior' : 'Ex: Manter descanso obrigatório — escalar reserva da filial'}" ${isApprove ? '' : 'required'}></textarea>
      </div>
    `;
    setFooter(isApprove ? 'Aprovar e Liberar Motorista' : 'Confirmar Recusa');
  } else if (type === 'historico_motorista') {
    if (!getMotoristaById(targetId)) { activeModal = null; return; }
    renderDriverHistoryModalContent(targetId);
  } else if (type === 'historico_manutencao') {
    const parsed = parseUnitRef(targetId);
    if (!getFleetUnit(parsed.kind, parsed.id)) { activeModal = null; return; }
    renderMaintenanceHistoryModalContent(targetId);
  } else if (type === 'gerenciar_servicos') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit || !getMaintenanceWorkflowTarget(unit, kind)) { activeModal = null; return; }
    renderServicesModalContent(targetId);
  } else if (type === 'enviar_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) { activeModal = null; return; }
    const req = unit.solicitacaoManutencao;
    const defaultTipo = req?.tipoManutencao || (req?.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');
    const defaultMotivo = req?.motivo || '';
    const defaultPrazo = req?.prazoConclusao || '';
    const defaultServicos = (req?.servicos || []).map(s => s.descricao).join('\n');

    titleEl.textContent = `Enviar p/ Manutenção — ${getUnitLabel(unit, kind)}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        ${req
          ? `Atendendo solicitação aberta em <strong>${formatDateShortBR(req.dataSolicitacaoEm)}</strong> (${formatElapsed(req.dataSolicitacaoEm)} atrás). O tempo de espera será gravado automaticamente.`
          : `Enviando diretamente da Programação para a fila da Manutenção. A oficina poderá adicionar e aprovar os serviços que serão feitos.`}
      </div>
      ${buildMaintTypeFieldHtml('f-env-tipo', 'f-env-tipo-custom', defaultTipo, 'Tipo de Manutenção *')}
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-env-motivo">Motivo / Ocorrência *</label>
          <input class="form-input" id="f-env-motivo" value="${escapeHtml(defaultMotivo)}" placeholder="Ex: Problema no freio / Revisão" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-env-prazo">Prazo de conclusão (opcional)</label>
          <input class="form-input" type="date" id="f-env-prazo" value="${escapeHtml(defaultPrazo)}" />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-env-servicos">Serviços previstos (1 por linha — opcional)</label>
        <textarea class="form-textarea" id="f-env-servicos" rows="3" placeholder="Ex: Troca de óleo&#10;Revisão de freios">${escapeHtml(defaultServicos)}</textarea>
      </div>
    `;
    setFooter('Confirmar Entrada na Oficina', 'btn-amber');
  } else if (type === 'editar_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    const wf = getMaintenanceWorkflowTarget(unit, kind);
    if (!unit || !wf) { activeModal = null; return; }
    const curTipo = (wf.target.tipoManutencao || '').trim() || (wf.target.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');

    titleEl.textContent = `Editar Tipo de Manutenção — ${getUnitLabel(unit, kind)}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Atualize a classificação, o motivo ou o prazo desta manutenção (${wf.isOficina ? 'Veículo na oficina' : 'Solicitação aguardando Programação'}).
      </div>
      ${buildMaintTypeFieldHtml('f-edit-mnt-tipo', 'f-edit-mnt-tipo-custom', curTipo, 'Tipo de Manutenção *')}
      <div class="form-field">
        <label class="form-label" for="f-edit-mnt-motivo">Motivo / Descrição *</label>
        <input class="form-input" id="f-edit-mnt-motivo" value="${escapeHtml(wf.target.motivo || '')}" placeholder="Ex: Troca pastilha de freio / Câmeras e estribo" required />
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-edit-mnt-urgencia">Urgência / Categoria</label>
          <select class="form-select" id="f-edit-mnt-urgencia">
            <option value="alta" ${wf.target.urgencia === 'alta' ? 'selected' : ''}>Alta — Urgente</option>
            <option value="media" ${(!wf.target.urgencia || wf.target.urgencia === 'media') ? 'selected' : ''}>Média — Normal</option>
            <option value="preventiva" ${wf.target.urgencia === 'preventiva' ? 'selected' : ''}>Preventiva — Programada</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-edit-mnt-prazo">Prazo de conclusão</label>
          <input class="form-input" type="date" id="f-edit-mnt-prazo" value="${escapeHtml(wf.target.prazoConclusao || '')}" />
        </div>
      </div>
    `;
    setFooter('Salvar Alterações');
  } else if (type === 'atualizar_doc') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) { activeModal = null; return; }
    const docInfo = getDocExpirationInfo(unit.docVencimento);
    titleEl.textContent = `Atualizar Documento — ${getUnitLabel(unit, kind)}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Veículo: <strong>${escapeHtml(getUnitLabel(unit, kind))}</strong><br/>
        Situação atual do documento: <strong>${escapeHtml(docInfo.text)}</strong>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-manut-doc-venc">Nova data de vencimento do Doc *</label>
        <input class="form-input" type="date" id="f-manut-doc-venc" value="${escapeHtml(unit.docVencimento || '')}" required />
      </div>
    `;
    setFooter('Salvar Vencimento');
  } else if (type === 'solicitar_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) { activeModal = null; return; }
    const existing = unit.solicitacaoManutencao;
    const semInfo = getDaysWithoutMaintenanceInfo(unit);
    const defaultDate = existing?.dataSolicitacaoEm
      ? existing.dataSolicitacaoEm.slice(0, 10)
      : ymdFromNow(0);
    const defaultTipo = existing?.tipoManutencao || (existing?.urgencia === 'preventiva' ? 'Preventiva' : 'Corretiva');
    const defaultPrazo = existing?.prazoConclusao || '';
    const defaultSvcs = (existing?.servicos || []).map(s => s.descricao).join('\n');

    titleEl.textContent = `${existing ? 'Editar Solicitação' : 'Nova Solicitação de Manutenção'} — ${getUnitLabel(unit, kind)}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Gera uma <strong>notificação no Controle de Frota</strong> (${semInfo.days !== null ? `${semInfo.days} dias sem manutenção` : 'sem manutenção prévia'}) e mede os dias até a Programação encostar o veículo.
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-sol-data">Data da Solicitação *</label>
          <input class="form-input" type="date" id="f-sol-data" value="${escapeHtml(defaultDate)}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-sol-prazo">Prazo de conclusão previsto</label>
          <input class="form-input" type="date" id="f-sol-prazo" value="${escapeHtml(defaultPrazo)}" />
        </div>
      </div>
      ${buildMaintTypeFieldHtml('f-sol-tipo', 'f-sol-tipo-custom', defaultTipo, 'Tipo de Manutenção *')}
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-sol-urgencia">Urgência *</label>
          <select class="form-select" id="f-sol-urgencia">
            <option value="alta" ${existing?.urgencia === 'alta' ? 'selected' : ''}>Alta — Parar assim que possível</option>
            <option value="media" ${(!existing || existing.urgencia === 'media') ? 'selected' : ''}>Média — Programar parada</option>
            <option value="preventiva" ${existing?.urgencia === 'preventiva' ? 'selected' : ''}>Preventiva — Revisão periódica</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-sol-motivo">Motivo / Resumo *</label>
          <input class="form-input" id="f-sol-motivo" value="${escapeHtml(existing?.motivo || '')}" placeholder="Ex: Pastilha de freio / Elétrica" required />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-sol-servicos">Serviços previstos p/ checklist (1 por linha — opcional)</label>
        <textarea class="form-textarea" id="f-sol-servicos" rows="3" placeholder="Ex: Trocar pastilhas dianteiras&#10;Testar válvulas pneumáticas">${escapeHtml(defaultSvcs)}</textarea>
      </div>
    `;
    const cancelBtn = existing
      ? `<button type="button" class="btn btn-danger-outline" onclick="cancelarSolicitacaoManutencao('${kind}', '${id}'); closeModal();">Cancelar Solicitação</button>`
      : '';
    setFooter(existing ? 'Atualizar Solicitação' : 'Enviar Solicitação p/ Programação', 'btn-primary', cancelBtn);
  } else if (type === 'concluir_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit || !getUnitInMaintenance(unit, kind)) { activeModal = null; return; }
    const active = unit.manutencaoAtiva;
    const svcSummary = getServicesSummary(active?.servicos);
    const dlInfo = getDeadlineStatusInfo(active?.prazoConclusao, new Date().toISOString());
    const hasPendingSvcs = svcSummary.total > 0 && svcSummary.pendentes > 0;

    titleEl.textContent = `Concluir / Liberar — ${getUnitLabel(unit, kind)}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        <strong>${escapeHtml(getUnitLabel(unit, kind))}</strong> está na oficina há <strong>${formatElapsed(active?.entradaEm || unit.manutencaoDesde)}</strong>.
        ${active?.prazoConclusao ? `<br/>Prazo: <strong>${escapeHtml(dlInfo.text)}</strong>.` : ''}
      </div>
      ${hasPendingSvcs ? `
        <div class="maint-alert-box">
          <div class="maint-alert-head">
            <span>Existem ${svcSummary.pendentes} de ${svcSummary.total} serviços ainda não aprovados</span>
          </div>
          <div class="maint-alert-sub">
            <span>Aprove todos os serviços executados antes de concluir a manutenção.</span>
          </div>
        </div>
      ` : (svcSummary.total > 0 ? `
        <div class="obs-alert-box neutral" style="border-left-color:#10b981; color:#047857;">
          Todos os ${svcSummary.total} serviços foram marcados como <strong>Aprovados</strong>.
        </div>
      ` : '')}
      <div class="form-field">
        <label class="form-label" for="f-concluir-obs">Serviço realizado / Observação final (opcional)</label>
        <input class="form-input" id="f-concluir-obs" placeholder="Ex: Peças trocadas, teste de rodagem aprovado" />
      </div>
    `;
    if (hasPendingSvcs) {
      footerEl.innerHTML = `
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancelar</button>
        <button type="button" class="btn btn-primary" onclick="openServicesModal('${kind}', '${id}')">Aprovar Serviços (${svcSummary.aprovados}/${svcSummary.total})</button>
      `;
    } else {
      setFooter('Concluir e Liberar Veículo', 'btn-green');
    }
  } else if (type === 'gr_checklist') {
    const { kind, id } = parseUnitRef(targetId);
    if (!getFleetUnit(kind, id)) { activeModal = null; return; }
    renderGrChecklistModalContent(targetId);
  } else if (type === 'gr_editar_motorista') {
    const m = getMotoristaById(targetId);
    if (!m) { activeModal = null; return; }
    const gr = normalizeDriverGr(m.gr, m);
    const modalCard = document.querySelector('#modal-backdrop .modal-card');
    if (modalCard) modalCard.classList.add('modal-wide');

    titleEl.textContent = `Ficha GR Motorista — ${m.nome}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        <strong>${escapeHtml(m.nome)}</strong> • CNH <strong>${escapeHtml(m.cnh)}</strong> • Tel: ${escapeHtml(m.telefone || 'Não informado')}
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grm-status">Parecer / Status GR *</label>
          <select class="form-select" id="f-grm-status">
            <option value="apto" ${gr.status === 'apto' ? 'selected' : ''}>Apto / Liberado GR</option>
            <option value="pendente" ${gr.status === 'pendente' ? 'selected' : ''}>Pendência GR</option>
            <option value="bloqueado" ${gr.status === 'bloqueado' ? 'selected' : ''}>Bloqueado GR</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grm-ger">Gerenciadora de Risco *</label>
          <input class="form-input" id="f-grm-ger" value="${escapeHtml(gr.gerenciadora)}" placeholder="Ex: Buonny, Pamcary, Brasrisk..." required />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grm-cpf">CPF</label>
          <input class="form-input" id="f-grm-cpf" value="${escapeHtml(gr.cpf)}" placeholder="000.000.000-00" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grm-rg">RG</label>
          <input class="form-input" id="f-grm-rg" value="${escapeHtml(gr.rg)}" placeholder="00.000.000-0" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grm-prot">Protocolo Pesquisa</label>
          <input class="form-input" id="f-grm-prot" value="${escapeHtml(gr.protocolo)}" placeholder="Ex: BNY-90412" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grm-pesq-val">Validade Pesquisa GR</label>
          <input class="form-input" type="date" id="f-grm-pesq-val" value="${escapeHtml(gr.pesquisaValidade)}" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grm-cnh-val">Vencimento CNH</label>
          <input class="form-input" type="date" id="f-grm-cnh-val" value="${escapeHtml(gr.cnhValidade)}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grm-tox-val">Vencimento Toxicológico</label>
          <input class="form-input" type="date" id="f-grm-tox-val" value="${escapeHtml(gr.toxicologicoValidade)}" />
        </div>
      </div>
      <div class="prep-chips-grid">
        <label class="prep-chip-toggle"><input type="checkbox" id="f-grm-mopp" ${gr.mopp ? 'checked' : ''} /> Curso MOPP Válido</label>
        <label class="prep-chip-toggle"><input type="checkbox" id="f-grm-blind" ${gr.cursoBlindado ? 'checked' : ''} /> Treinamento Carga Blindada / Escolta</label>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-grm-obs">Observações GR / Restrições</label>
        <textarea class="form-textarea" id="f-grm-obs" rows="2" placeholder="Restrições de rota, horários, pendências cadastrais...">${escapeHtml(gr.obs)}</textarea>
      </div>
    `;
    setFooter(
      'Salvar Ficha GR',
      'btn-primary',
      `<button type="button" class="btn btn-green" onclick="salvarEAprovarFichaDriverGr('${m.id}')">✓ Salvar e Aprovar GR</button>`
    );
  } else if (type === 'gr_editar_veiculo') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) { activeModal = null; return; }
    const gr = normalizeVehicleGr(unit.gr, unit, kind);
    const modalCard = document.querySelector('#modal-backdrop .modal-card');
    if (modalCard) modalCard.classList.add('modal-wide');

    titleEl.textContent = `Ficha GR Veículo — ${getUnitLabel(unit, kind)}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Veículo: <strong>${escapeHtml(getUnitLabel(unit, kind))}</strong>${kind === 'cavalo' ? ` • ${escapeHtml(unit.modelo || '')}` : ` • ${escapeHtml(unit.subtipo || '')}`}
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grv-status">Parecer / Status GR *</label>
          <select class="form-select" id="f-grv-status">
            <option value="apto" ${gr.status === 'apto' ? 'selected' : ''}>Apto / Liberado GR</option>
            <option value="pendente" ${gr.status === 'pendente' ? 'selected' : ''}>Pendência GR</option>
            <option value="bloqueado" ${gr.status === 'bloqueado' ? 'selected' : ''}>Bloqueado GR</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grv-sinal">Status do Sinal *</label>
          <select class="form-select" id="f-grv-sinal">
            <option value="ok" ${gr.sinalStatus === 'ok' ? 'selected' : ''}>Sinal OK (Ativo)</option>
            <option value="alerta" ${gr.sinalStatus === 'alerta' ? 'selected' : ''}>Em Alerta / Oscilando</option>
            <option value="sem_sinal" ${gr.sinalStatus === 'sem_sinal' ? 'selected' : ''}>Sem Sinal</option>
          </select>
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grv-rast">Rastreador Principal</label>
          <input class="form-input" id="f-grv-rast" value="${escapeHtml(gr.rastreadorPrincipal)}" placeholder="Ex: Sascar Satelital, Omnilink..." />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grv-id">ID / Serial Rastreador</label>
          <input class="form-input" id="f-grv-id" value="${escapeHtml(gr.idRastreador)}" placeholder="Ex: SSC-99881" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grv-isca">Redundância / Isca</label>
          <input class="form-input" id="f-grv-isca" value="${escapeHtml(gr.redundanciaIsca)}" placeholder="Ex: Omnilink Isca, LoJack..." />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grv-chk-val">Validade Checklist GR</label>
          <input class="form-input" type="date" id="f-grv-chk-val" value="${escapeHtml(gr.checklistValidade)}" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-grv-antt">ANTT / RNTRC</label>
          <input class="form-input" id="f-grv-antt" value="${escapeHtml(gr.antt)}" placeholder="Ex: RNTRC 44102930" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-grv-antt-val">Validade ANTT</label>
          <input class="form-input" type="date" id="f-grv-antt-val" value="${escapeHtml(gr.anttValidade)}" />
        </div>
      </div>
      ${renderGrTechFormBlock(gr.tecnologias)}
      <div class="form-field">
        <label class="form-label" for="f-grv-obs">Observações GR</label>
        <textarea class="form-textarea" id="f-grv-obs" rows="2" placeholder="Observações de risco, apólice, exigência de escolta...">${escapeHtml(gr.obs)}</textarea>
      </div>
    `;
    setFooter(
      'Salvar Ficha GR',
      'btn-primary',
      `<button type="button" class="btn btn-green" onclick="salvarEAprovarFichaVehicleGr('${kind}', '${id}')">✓ Salvar e Aprovar GR</button>`
    );
  } else if (type === 'gr_ocorrencia') {
    const [rawKind, ...rest] = String(targetId || '').split(':');
    const id = rest.join(':');
    const isDriver = rawKind === 'motorista';
    const targetObj = isDriver ? getMotoristaById(id) : getFleetUnit(rawKind, id);
    if (!targetObj) { activeModal = null; return; }
    const alvoLabel = isDriver ? `Motorista ${targetObj.nome}` : getUnitLabel(targetObj, rawKind);
    const curStatus = isDriver ? normalizeDriverGr(targetObj.gr, targetObj).status : normalizeVehicleGr(targetObj.gr, targetObj, rawKind).status;

    titleEl.textContent = `Ocorrência GR — ${alvoLabel}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Registre uma ocorrência, auditoria ou alteração de parecer de risco para <strong>${escapeHtml(alvoLabel)}</strong>.
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-gro-acao">Tipo de Registro *</label>
          <input class="form-input" id="f-gro-acao" placeholder="Ex: Alerta de Sinal, Auditoria, Liberação" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-gro-status">Atualizar Parecer GR *</label>
          <select class="form-select" id="f-gro-status">
            <option value="apto" ${curStatus === 'apto' ? 'selected' : ''}>Apto / Liberado GR</option>
            <option value="pendente" ${curStatus === 'pendente' ? 'selected' : ''}>Pendência GR</option>
            <option value="bloqueado" ${curStatus === 'bloqueado' ? 'selected' : ''}>Bloqueado GR</option>
          </select>
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-gro-resumo">Descrição / Resumo da Ocorrência *</label>
        <textarea class="form-textarea" id="f-gro-resumo" rows="3" placeholder="Descreva o ocorrido ou ação tomada pelo Gerenciamento de Risco..." required></textarea>
      </div>
    `;
    setFooter('Registrar Ocorrência GR', 'btn-primary');
  } else if (type === 'alterar_senha') {
    const logged = getLoggedUser();
    if (!logged) { activeModal = null; return; }
    const emp = getCurrentEmpresa();
    const roleText = logged.perfil === 'admin_master'
      ? 'Admin Master'
      : (logged.perfil === 'admin' ? 'Admin Empresa' : 'Operador');

    titleEl.textContent = 'Configurações da Conta';
    bodyEl.innerHTML = `
      <div class="admin-subbox" style="margin-bottom:4px;">
        <div style="font-weight:700; color:var(--text-main);">${escapeHtml(logged.nome)}</div>
        <div style="font-size:12px; color:#64748b; margin-top:2px;">@${escapeHtml(logged.login)} • ${roleText} • ${escapeHtml(emp?.nome || 'Plataforma')}</div>
      </div>
      <div class="form-field">
        <label class="form-label">Nome de Exibição *</label>
        <input class="form-input" type="text" id="f-conta-nome" value="${escapeHtml(logged.nome)}" required />
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Nova Senha (opcional)</label>
          <input class="form-input" type="password" id="f-nova-senha" placeholder="Deixe vazio para manter" autocomplete="new-password" />
        </div>
        <div class="form-field">
          <label class="form-label">Confirmar Senha</label>
          <input class="form-input" type="password" id="f-confirma-senha" placeholder="Repita a nova senha" autocomplete="new-password" />
        </div>
      </div>
    `;
    setFooter('Salvar Configurações');
  } else if (type === 'novo_login' || type === 'editar_login') {
    const isEdit = type === 'editar_login';
    const u = isEdit ? platformState.usuarios.find(x => x.id === targetId) : null;
    if (isEdit && !u) { activeModal = null; return; }
    const emp = getCurrentEmpresa();
    const cloudMode = isCloudActive();

    if (cloudMode) {
      titleEl.textContent = isEdit ? `Editar Perfil — ${u.nome}` : 'Pré-Autorizar Convite de Usuário';
      bodyEl.innerHTML = `
        ${!isEdit ? `
          <div class="alert-info">
            Informe o e-mail e setor do colega. Ele entrará usando a aba <strong>Convite</strong> com o código <strong>${escapeHtml(emp?.codigo_convite || '')}</strong> e herdará o setor automaticamente.
          </div>
        ` : ''}
        <div class="form-field">
          <label class="form-label">Nome completo *</label>
          <input class="form-input" id="f-user-nome" value="${escapeHtml(u?.nome || '')}" placeholder="Ex: Maria Souza" ${isEdit ? 'disabled' : 'required'} />
        </div>
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">E-mail corporativo *</label>
            <input class="form-input" type="email" id="f-user-login" value="${escapeHtml(u?.login || '')}" placeholder="Ex: maria@empresa.com" ${isEdit ? 'disabled' : 'required'} />
          </div>
          <div class="form-field">
            <label class="form-label">${isEdit ? 'CPF' : 'CPF (opcional)'}</label>
            <input class="form-input" id="f-user-cpf" value="${escapeHtml(u?.cpf || '')}" placeholder="000.000.000-00" ${isEdit ? 'disabled' : ''} />
            <input type="hidden" id="f-user-senha" value="" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">Perfil Setorial *</label>
            <select class="form-select" id="f-user-perfil">
              <option value="operador" ${(!u?.perfil || u?.perfil === 'operador') ? 'selected' : ''}>Operador / Programação</option>
              <option value="gestao" ${u?.perfil === 'gestao' ? 'selected' : ''}>Gestão Operacional</option>
              <option value="manutencao" ${u?.perfil === 'manutencao' ? 'selected' : ''}>Manutenção / Oficina</option>
              <option value="compras" ${u?.perfil === 'compras' ? 'selected' : ''}>Compras / Suprimentos</option>
              <option value="gr" ${u?.perfil === 'gr' ? 'selected' : ''}>Gerenciamento de Risco</option>
              <option value="admin" ${u?.perfil === 'admin' ? 'selected' : ''}>Admin da Empresa</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Empresa</label>
            <input class="form-input" value="${escapeHtml(emp?.nome || '')}" disabled />
          </div>
        </div>
      `;
      setFooter(isEdit ? 'Salvar Perfil Setorial' : 'Gerar Convite');
    } else {
      titleEl.textContent = isEdit ? `Editar Login — @${u.login}` : 'Criar Novo Login';
      bodyEl.innerHTML = `
        <div class="form-field">
          <label class="form-label">Nome completo *</label>
          <input class="form-input" id="f-user-nome" value="${escapeHtml(u?.nome || '')}" placeholder="Ex: Maria Souza" required />
        </div>
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">Login de acesso *</label>
            <input class="form-input" id="f-user-login" value="${escapeHtml(u?.login || '')}" placeholder="Ex: maria" required />
          </div>
          <div class="form-field">
            <label class="form-label">${isEdit ? 'Nova senha (deixe vazio p/ manter)' : 'Senha inicial *'}</label>
            <input class="form-input" type="password" id="f-user-senha" placeholder="Senha" ${isEdit ? '' : 'required'} />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-field">
            <label class="form-label">Perfil *</label>
            <select class="form-select" id="f-user-perfil">
              <option value="operador" ${(!u?.perfil || u?.perfil === 'operador') ? 'selected' : ''}>Operador / Programação</option>
              <option value="gestao" ${u?.perfil === 'gestao' ? 'selected' : ''}>Gestão Operacional</option>
              <option value="manutencao" ${u?.perfil === 'manutencao' ? 'selected' : ''}>Manutenção / Oficina</option>
              <option value="compras" ${u?.perfil === 'compras' ? 'selected' : ''}>Compras / Suprimentos</option>
              <option value="gr" ${u?.perfil === 'gr' ? 'selected' : ''}>Gerenciamento de Risco</option>
              <option value="admin" ${u?.perfil === 'admin' ? 'selected' : ''}>Admin da Empresa</option>
              ${isMaster() ? `<option value="admin_master" ${u?.perfil === 'admin_master' ? 'selected' : ''}>Admin Master</option>` : ''}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Empresa vinculada *</label>
            <select class="form-select" id="f-user-empresa" ${!isMaster() ? 'disabled' : ''}>
              ${platformState.empresas.map(e => `<option value="${e.id}" ${(u?.empresaId || emp?.id) === e.id ? 'selected' : ''}>${escapeHtml(e.nome)}</option>`).join('')}
            </select>
          </div>
        </div>
      `;
      setFooter(isEdit ? 'Salvar Alterações' : 'Criar Login');
    }
  } else if (type === 'nova_empresa') {
    titleEl.textContent = 'Cadastrar Nova Empresa na Plataforma';
    bodyEl.innerHTML = `
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Nome da Empresa *</label>
          <input class="form-input" id="f-emp-nome" placeholder="Ex: Expresso Sul" required />
        </div>
        <div class="form-field">
          <label class="form-label">CNPJ (opcional)</label>
          <input class="form-input" id="f-emp-cnpj" placeholder="00.000.000/0001-00" />
        </div>
      </div>
      <div class="alert-info">Crie abaixo o primeiro login de <strong>Admin</strong> desta empresa:</div>
      <div class="form-field">
        <label class="form-label">Nome do Admin *</label>
        <input class="form-input" id="f-emp-admin-nome" placeholder="Ex: Carlos Gerente" required />
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label">Login *</label>
          <input class="form-input" id="f-emp-admin-login" placeholder="Ex: carlos.sul" required />
        </div>
        <div class="form-field">
          <label class="form-label">Senha *</label>
          <input class="form-input" type="password" id="f-emp-admin-senha" placeholder="Senha inicial" required />
        </div>
      </div>
    `;
    setFooter('Criar Empresa e Admin');
  } else if (type === 'solicitar_compra') {
    if (!requireSectorAccess('compras_solicitar', 'solicitar compra de peças')) { activeModal = null; return; }
    const entries = getAllMaintenanceEntries();
    const defaultRef = targetId || (entries[0] ? `${entries[0].kind}:${entries[0].unit.id}` : 'estoque:geral');
    let defaultInMaint = false;
    if (defaultRef !== 'estoque:geral') {
      const parsed = parseUnitRef(defaultRef);
      defaultInMaint = getUnitInMaintenance(getFleetUnit(parsed.kind, parsed.id), parsed.kind);
    }

    titleEl.textContent = 'Solicitar Peça / Compra para Manutenção';
    bodyEl.innerHTML = `
      <div class="alert-info">
        Envie uma requisição de peças ao setor de <strong>Compras</strong>. Pedidos com <em>Veículo Parado</em> ganham prioridade no Painel de Compras.
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmp-unit">Veículo / Destino *</label>
          <select class="form-select" id="f-cmp-unit" onchange="onSolicitarCompraUnitChange(this)">
            <option value="estoque:geral" ${defaultRef === 'estoque:geral' ? 'selected' : ''}>Estoque Geral / Oficina</option>
            ${entries.map(e => {
              const ref = `${e.kind}:${e.unit.id}`;
              return `<option value="${ref}" ${ref === defaultRef ? 'selected' : ''}>${escapeHtml(e.categoria)} ${escapeHtml(e.placa)}${e.inMaintenance ? ' (Na Oficina)' : ''}</option>`;
            }).join('')}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmp-urg">Urgência *</label>
          <select class="form-select" id="f-cmp-urg">
            <option value="parado" ${defaultInMaint ? 'selected' : ''}>Veículo Parado (Urgente)</option>
            <option value="normal" ${!defaultInMaint ? 'selected' : ''}>Normal (Em Operação / Pátio)</option>
            <option value="preventiva">Preventiva / Estoque</option>
          </select>
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-cmp-serv">Vincular ao Serviço da Oficina (opcional)</label>
        <select class="form-select" id="f-cmp-serv">
          ${getMaintenanceServicesOptionsHtml(defaultRef)}
        </select>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-cmp-item">Descrição da Peça / Material *</label>
        <input class="form-input" id="f-cmp-item" placeholder="Ex: Jogo de pastilhas dianteiras + sensor ABS" required />
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmp-cat">Categoria</label>
          <input class="form-input" id="f-cmp-cat" value="Mecânica &amp; Freios" placeholder="Ex: Elétrica, Refrigeração..." />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmp-qtd">Qtde / Unidade</label>
          <div style="display:flex; gap:6px;">
            <input class="form-input" type="number" min="1" id="f-cmp-qtd" value="1" required />
            <input class="form-input" id="f-cmp-un" value="Kit" placeholder="Un, Kit, L" style="width:95px;" />
          </div>
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmp-prev">Prazo Desejado</label>
          <input class="form-input" type="date" id="f-cmp-prev" value="${ymdFromNow(2)}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmp-obs">Observações p/ Compras</label>
          <input class="form-input" id="f-cmp-obs" placeholder="Código original, chassi ou urgência..." />
        </div>
      </div>
    `;
    setFooter('Enviar Solicitação p/ Compras');
  } else if (type === 'compras_cotacoes') {
    if (!requireSectorAccess('compras', 'gerenciar cotações de compra')) { activeModal = null; return; }
    renderComprasCotacoesModalContent(targetId);
  } else if (type === 'compras_aprovar') {
    if (!requireSectorAccess('compras', 'aprovar pedido e emitir OC')) { activeModal = null; return; }
    const c = getCompraById(targetId);
    if (!c) { activeModal = null; return; }
    const quotes = c.cotacoes || [];
    const forns = state.fornecedores || [];
    const winnerQuote = quotes.find(q => q.escolhida) || quotes[0];
    const defaultSourceVal = winnerQuote ? `cot:${winnerQuote.id}` : (c.fornecedorId ? `forn:${c.fornecedorId}` : '');
    const defaultVal = winnerQuote ? getCotacaoTotal(winnerQuote, c.quantidade).toFixed(2) : (c.valorAprovado ? Number(c.valorAprovado).toFixed(2) : '');
    const defaultPrev = c.previsaoEntrega || ymdFromNow(winnerQuote?.prazoDias || 2);

    titleEl.textContent = `Aprovar Pedido / Emitir OC — ${c.numero}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        <strong>${escapeHtml(c.item)}</strong> (${c.quantidade} ${escapeHtml(c.unidade)})<br/>
        Destino: ${escapeHtml(c.placaLabel)}
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmpa-source">Fornecedor / Cotação Escolhida</label>
          <select class="form-select" id="f-cmpa-source" onchange="onAprovarCompraSupplierChange('${c.id}', this)">
            <option value="">— Selecionar abaixo ou digitar nome —</option>
            ${quotes.length ? `<optgroup label="Cotações do Pedido">${quotes.map(q => `<option value="cot:${q.id}" ${defaultSourceVal === `cot:${q.id}` ? 'selected' : ''}>${escapeHtml(q.fornecedorNome)} — ${escapeHtml(formatCurrencyBRL(getCotacaoTotal(q, c.quantidade)))} (${q.prazoDias}d)</option>`).join('')}</optgroup>` : ''}
            ${forns.length ? `<optgroup label="Fornecedores Cadastrados">${forns.map(f => `<option value="forn:${f.id}" ${defaultSourceVal === `forn:${f.id}` ? 'selected' : ''}>${escapeHtml(f.nome)} (${f.prazoPadraoDias}d)</option>`).join('')}</optgroup>` : ''}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmpa-forn-custom">Ou informar fornecedor direto</label>
          <input class="form-input" id="f-cmpa-forn-custom" value="${!defaultSourceVal ? escapeHtml(c.fornecedorNome || '') : ''}" placeholder="Nome da loja / fornecedor" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmpa-val">Valor Total Aprovado (R$) *</label>
          <input class="form-input" type="number" step="0.01" min="0" id="f-cmpa-val" value="${escapeHtml(defaultVal)}" placeholder="Ex: 680.00" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmpa-prev">Previsão de Entrega *</label>
          <input class="form-input" type="date" id="f-cmpa-prev" value="${escapeHtml(defaultPrev)}" required />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-cmpa-obs">Condições / Observações da OC</label>
        <input class="form-input" id="f-cmpa-obs" value="${escapeHtml(c.obs || '')}" placeholder="Ex: Boleto 28d, entregar na oficina..." />
      </div>
    `;
    setFooter('Aprovar e Emitir OC', 'btn-green');
  } else if (type === 'compras_transito') {
    if (!requireSectorAccess('compras', 'marcar pedido em trânsito')) { activeModal = null; return; }
    const c = getCompraById(targetId);
    if (!c) { activeModal = null; return; }

    titleEl.textContent = `Marcar Em Trânsito — ${c.numero}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        <strong>${escapeHtml(c.item)}</strong> • Fornecedor: <strong>${escapeHtml(c.fornecedorNome || 'Não informado')}</strong>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmpt-nf">Nota Fiscal / Rastreio</label>
          <input class="form-input" id="f-cmpt-nf" value="${escapeHtml(c.nfNumero || '')}" placeholder="Ex: NF-99104 ou Motoboy" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmpt-prev">Previsão Atualizada de Chegada *</label>
          <input class="form-input" type="date" id="f-cmpt-prev" value="${escapeHtml(c.previsaoEntrega || ymdFromNow(1))}" required />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-cmpt-obs">Observações de Entrega</label>
        <input class="form-input" id="f-cmpt-obs" value="${escapeHtml(c.obs || '')}" placeholder="Horário previsto na portaria / oficina..." />
      </div>
    `;
    setFooter('Confirmar Despacho / Em Trânsito', 'btn-blue');
  } else if (type === 'compras_receber') {
    if (!requireSectorAccess('compras_receber', 'confirmar entrega de peças na oficina')) { activeModal = null; return; }
    const c = getCompraById(targetId);
    if (!c) { activeModal = null; return; }
    const linkedUnit = (c.kind && c.unitId && c.kind !== 'estoque') ? getFleetUnit(c.kind, c.unitId) : null;
    const wf = linkedUnit ? getMaintenanceWorkflowTarget(linkedUnit, c.kind) : null;
    const linkedSvc = (c.servicoId && wf?.target?.servicos)
      ? wf.target.servicos.find(s => s.id === c.servicoId)
      : null;

    titleEl.textContent = `Confirmar Recebimento na Oficina — ${c.numero}`;
    bodyEl.innerHTML = `
      <div class="alert-info">
        Item: <strong>${escapeHtml(c.item)}</strong> (${c.quantidade} ${escapeHtml(c.unidade)})<br/>
        Destino: <strong>${escapeHtml(c.placaLabel)}</strong>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-cmpr-nf">Nota Fiscal *</label>
          <input class="form-input" id="f-cmpr-nf" value="${escapeHtml(c.nfNumero || '')}" placeholder="Ex: NF-98501" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-cmpr-rec">Recebido por *</label>
          <input class="form-input" id="f-cmpr-rec" value="${escapeHtml(getLoggedUser()?.nome || getCurrentUser() || 'Oficina')}" required />
        </div>
      </div>
      ${linkedSvc && !linkedSvc.aprovado && !wf.isSolicitacao ? `
        <label class="prep-chip-toggle" style="margin-bottom:4px;">
          <input type="checkbox" id="f-cmpr-svc-ok" />
          Já concluir / aprovar o serviço vinculado: <strong>${escapeHtml(linkedSvc.descricao)}</strong>
        </label>
      ` : ''}
      <div class="form-field">
        <label class="form-label" for="f-cmpr-obs">Observação do Recebimento</label>
        <input class="form-input" id="f-cmpr-obs" placeholder="Conferido na oficina sem avarias..." />
      </div>
    `;
    setFooter('Confirmar Entrega na Oficina', 'btn-green');
  } else if (type === 'novo_fornecedor' || type === 'editar_fornecedor') {
    if (!requireSectorAccess('compras', 'gerenciar fornecedores')) { activeModal = null; return; }
    const isEdit = type === 'editar_fornecedor';
    const f = isEdit ? getFornecedorById(targetId) : null;
    if (isEdit && !f) { activeModal = null; return; }

    titleEl.textContent = isEdit ? `Editar Fornecedor — ${f.nome}` : 'Cadastrar Fornecedor';
    bodyEl.innerHTML = `
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-forn-nome">Razão Social / Nome *</label>
          <input class="form-input" id="f-forn-nome" value="${escapeHtml(f?.nome || '')}" placeholder="Ex: AutoPeças Paulista Diesel" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-forn-cnpj">CNPJ</label>
          <input class="form-input" id="f-forn-cnpj" value="${escapeHtml(f?.cnpj || '')}" placeholder="00.000.000/0001-00" maxlength="18" oninput="maskCnpjInput(this)" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-forn-cat">Especialidade / Categoria *</label>
          <input class="form-input" id="f-forn-cat" value="${escapeHtml(f?.categoria || 'Mecânica & Freios')}" placeholder="Ex: Elétrica, Refrigeração..." required />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-forn-prazo">Prazo Médio (dias) *</label>
          <input class="form-input" type="number" min="0" id="f-forn-prazo" value="${f ? f.prazoPadraoDias : 2}" required />
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-field">
          <label class="form-label" for="f-forn-contato">Contato / Vendedor</label>
          <input class="form-input" id="f-forn-contato" value="${escapeHtml(f?.contato || '')}" placeholder="Ex: Marcos / Balcão" />
        </div>
        <div class="form-field">
          <label class="form-label" for="f-forn-tel">Telefone / WhatsApp</label>
          <input class="form-input" id="f-forn-tel" value="${escapeHtml(f?.telefone || '')}" placeholder="(11) 99999-0000" />
        </div>
      </div>
      <div class="form-field">
        <label class="form-label" for="f-forn-obs">Observações / Condições</label>
        <input class="form-input" id="f-forn-obs" value="${escapeHtml(f?.obs || '')}" placeholder="Faturamento 28d, entrega expressa..." />
      </div>
    `;
    setFooter(isEdit ? 'Salvar Fornecedor' : 'Cadastrar Fornecedor');
  } else if (type === 'kanbany_bridge') {
    const demandas = getKanbanyAllocatedDemands();
    const todasFrota = (kanbanyBridgeCache.cargasFrota || []).filter(c => c && c.vinculo === 'FROTA');
    const stLabels = {
      programacao: 'Programação',
      aguardando: 'Ag. Carreg.',
      carregando: 'Carregando',
      liberacao: 'Ag. GR',
      transito: 'Em Trânsito',
      ag_descarga: 'Ag. Descarga',
      entregue: 'Finalizado',
      cancelada: 'Cancelada'
    };
    titleEl.textContent = 'Integração Kanbany ↔ FrotaControl';
    backdrop.querySelector('.modal-card')?.classList.add('modal-wide');
    bodyEl.innerHTML = `
      <div class="alert-info">
        Status da Ponte: <strong>${kanbanyBridgeCache.connected ? 'Conectada (Servidor Local)' : 'Modo Local / Cache Compartilhado'}</strong> •
        ${todasFrota.length} demanda(s) FROTA no Kanbany (${demandas.length} ativa(s)).<br/>
        <strong>Em Trânsito</strong> coloca o veículo automaticamente em <em>Em Viagem</em>; <strong>Ag. Descarga / Finalizado</strong> move para <em>Carregadas</em> até a descarga física aqui no FrotaControl.
      </div>
      ${kanbanyBridgeCache.conflicts.length ? `
        <div class="alert-danger">
          <strong>Avisos na última sincronização:</strong>
          <ul style="margin:4px 0 0 18px; padding:0;">
            ${kanbanyBridgeCache.conflicts.map(err => `<li>${escapeHtml(err)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}
      <div class="kanbany-bridge-list">
        ${todasFrota.length ? todasFrota.map(c => {
          const m = findFrotaMatchForKanbanyDemand(c);
          const vLabel = m.matched ? `${m.primaryVehicle.categoria} ${m.primaryVehicle.placa} (${m.primaryVehicle.status})` : 'Placa não cadastrada nesta empresa';
          return `
            <div class="kanbany-bridge-item">
              <div class="kanbany-bridge-item-top">
                <strong>${escapeHtml(c.pedido || '#')} — ${escapeHtml(c.cliente || 'Cliente')}</strong>
                <span class="badge badge-kanbany">${escapeHtml(stLabels[c.status] || c.status)}</span>
              </div>
              <div style="font-size:12px; color:var(--text-muted);">
                ${escapeHtml(c.origem || '—')} → ${escapeHtml(c.destino || '—')} • Mot.: ${escapeHtml(c.motoristaNome || 'A definir')}
              </div>
              <div style="font-size:12px; color:var(--text-muted);">
                Placas Kanbany: <strong>${escapeHtml(c.placa || '—')}</strong>${c.carreta ? ' + Carreta <strong>' + escapeHtml(c.carreta) + '</strong>' : ''} •
                FrotaControl: <strong>${escapeHtml(vLabel)}</strong>
              </div>
            </div>
          `;
        }).join('') : '<div class="empty-state">Nenhuma demanda FROTA recebida do Kanbany ainda.</div>'}
      </div>
    `;
    setFooter(
      'Fechar',
      'btn-outline',
      `<button type="button" class="btn btn-primary" onclick="syncKanbanyBridge(true).then(() => openModal('kanbany_bridge'))">Sincronizar Agora</button>`
    );
  }

  refreshModalKanbanyConflictAlert();
  backdrop.classList.remove('hidden');
}

function closeModal() {
  activeModal = null;
  driverHistoryManualOpen = false;
  const backdrop = document.getElementById('modal-backdrop');
  backdrop.querySelector('.modal-card')?.classList.remove('modal-wide');
  backdrop.classList.add('hidden');
}

function handleBackdropClick(e) {
  if (e.target.id === 'modal-backdrop') closeModal();
}

function handleModalSubmit(e) {
  e.preventDefault();
  if (!activeModal) return;

  const { type, targetId } = activeModal;

  if (type === 'carregar' || type === 'carregar_rapido') {
    const vId = type === 'carregar' ? targetId : document.getElementById('f-veiculo-id').value;
    const v = getVehicleById(vId);
    if (!v) return;

    const statusPos = document.getElementById('f-status-pos').value;
    const cavaloEl = document.getElementById('f-cavalo-id');
    const b2El = document.getElementById('f-bitrem-b2-id');
    const motId = document.getElementById('f-motorista-id').value || null;
    const cavaloId = v.categoria === 'Carreta' && cavaloEl ? (cavaloEl.value || null) : null;
    const bitremParId = (v.categoria === 'Carreta' && v.bitremPosicao === 'B1' && b2El) ? (b2El.value || null) : null;
    const checkVehicle = { ...v, bitremParId };

    if (statusPos === 'em_viagem' && v.categoria === 'Carreta' && !cavaloId) {
      alert('Para sair Em Viagem com Carreta, selecione um Cavalo.');
      return;
    }
    if (statusPos === 'em_viagem' && !motId) {
      alert('Para sair Em Viagem, selecione o Motorista.');
      return;
    }
    const kbConflict = getKanbanyConflictsForDispatch({
      vehicleId: vId,
      cavaloId,
      motoristaId: motId,
      bitremB2Id: bitremParId,
      excludeCargaId: ''
    });
    if (kbConflict.blocked) {
      refreshModalKanbanyConflictAlert();
      alert(kbConflict.errors.join('\n'));
      return;
    }
    if (!validateDriverCnhOrAlert(motId, checkVehicle)) return;

    const nowIso = new Date().toISOString();
    syncCavaloAndDriverOnAssign(v, cavaloId, motId);
    v.status = statusPos;
    if (statusPos === 'em_viagem') v.localAtual = 'Em trânsito';
    v.cavaloId = cavaloId;
    v.motoristaId = motId;
    v.bitremParId = bitremParId;
    v.carga = {
      identificacao: document.getElementById('f-identificacao').value.trim(),
      volume: document.getElementById('f-volume').value.trim(),
      peso: document.getElementById('f-peso').value.trim(),
      destino: document.getElementById('f-destino').value.trim(),
      carregadoEm: formatNow(),
      carregadoTimestamp: nowIso,
      saidaEm: statusPos === 'em_viagem' ? formatNow() : null,
      saidaTimestamp: statusPos === 'em_viagem' ? nowIso : null
    };
    ensureUnitTelemetry(v, 'veiculo', true);
    showToast(`${v.categoria} ${v.placa} carregada com sucesso!`);
  } else if (type === 'retornar_patio') {
    const v = getVehicleById(targetId);
    if (!v) return;
    const localPatio = document.getElementById('f-local-patio').value.trim();
    const retornoObs = document.getElementById('f-retorno-obs').value.trim();
    const liberarEl = document.getElementById('f-liberar-retorno');
    const deveLiberar = !liberarEl || liberarEl.value === 'liberar';

    closeActiveTripForVehicle(v, 'Voltou carregada ao pátio');

    recordHistorico({
      tipo: 'retorno_patio',
      veiculo: `${v.categoria} ${v.placa}`,
      carga: v.carga?.identificacao || '',
      volume: v.carga?.volume || '',
      localDescarga: localPatio,
      obs: retornoObs
    });

    const coupledB2 = getBitremB2(v);
    if (coupledB2 && coupledB2.status === 'vazia') {
      coupledB2.localAtual = `Acoplada com B1 (${localPatio})`;
    }

    v.status = 'carregada';
    v.localAtual = localPatio;
    if (!v.carga) v.carga = {};
    v.carga.saidaEm = null;
    v.carga.saidaTimestamp = null;
    v.carga.retornoObs = retornoObs;
    if (deveLiberar) {
      v.cavaloId = null;
      v.motoristaId = null;
    }
    ensureUnitTelemetry(v, 'veiculo', true);
    showToast(`${v.categoria} ${v.placa} retornou carregada para "${localPatio}".`);
  } else if (type === 'descarregar') {
    const v = getVehicleById(targetId);
    if (!v) return;
    const localDescarga = document.getElementById('f-local-descarga').value.trim();
    const liberarEl = document.getElementById('f-liberar-conjunto');
    const deveLiberar = !liberarEl || liberarEl.value === 'liberar';

    if (v.status === 'em_viagem') {
      closeActiveTripForVehicle(v, 'Descarga concluída');
    }

    recordHistorico({
      tipo: 'descarga',
      veiculo: `${v.categoria} ${v.placa}`,
      carga: v.carga?.identificacao || '',
      volume: v.carga?.volume || '',
      localDescarga
    });

    const coupledB2 = getBitremB2(v);
    if (coupledB2 && coupledB2.status === 'vazia') {
      coupledB2.localAtual = localDescarga;
    }

    v.status = 'vazia';
    v.localAtual = localDescarga;
    if (v.carga?.kanbanyCargaId) {
      if (!state.kanbanyTransitions || typeof state.kanbanyTransitions !== 'object') state.kanbanyTransitions = {};
      const kId = String(v.carga.kanbanyCargaId);
      state.kanbanyTransitions[kId] = {
        ...(state.kanbanyTransitions[kId] || {}),
        unloadedAt: new Date().toISOString()
      };
    }
    v.carga = null;
    v.bitremParId = null;
    if (deveLiberar) {
      v.cavaloId = null;
      v.motoristaId = null;
    }
    ensureUnitTelemetry(v, 'veiculo', true);
    showToast(`${v.categoria} ${v.placa} descarregada em "${localDescarga}".`);
  } else if (type === 'engatar_b2') {
    const b1 = getVehicleById(targetId);
    if (!b1) return;
    const b2Id = document.getElementById('f-bitrem-b2-id').value;
    if (!b2Id) return;
    if (b1.motoristaId) {
      const mot = getMotoristaById(b1.motoristaId);
      if (mot && mot.cnh !== 'EE') {
        b1.motoristaId = null;
        showToast(`B2 acoplada! Motorista anterior (${mot.nome}, CNH ${mot.cnh}) foi desvinculado pois Bitrem exige CNH EE.`);
      } else {
        showToast(`Bitrem B1 + B2 acoplado em ${b1.placa}!`);
      }
    } else {
      showToast(`Bitrem B1 + B2 acoplado em ${b1.placa}!`);
    }
    b1.bitremParId = b2Id;
  } else if (type === 'mudar_local') {
    const v = getVehicleById(targetId);
    if (!v) return;
    v.localAtual = document.getElementById('f-novo-local').value.trim();
    ensureUnitTelemetry(v, 'veiculo', true);
    showToast(`Local de ${v.placa} atualizado.`);
  } else if (type === 'iniciar_viagem') {
    const v = getVehicleById(targetId);
    if (!v) return;
    const b2El = document.getElementById('f-bitrem-b2-id');
    const bitremParId = (v.categoria === 'Carreta' && v.bitremPosicao === 'B1' && b2El) ? (b2El.value || null) : v.bitremParId;
    const checkVehicle = { ...v, bitremParId };

    const motId = document.getElementById('f-motorista-id').value;
    const chosenCavaloId = v.categoria === 'Carreta' ? document.getElementById('f-cavalo-id').value : null;
    const kbConflict = getKanbanyConflictsForDispatch({
      vehicleId: targetId,
      cavaloId: chosenCavaloId,
      motoristaId: motId,
      bitremB2Id: bitremParId,
      excludeCargaId: v.carga?.kanbanyCargaId || ''
    });
    if (kbConflict.blocked) {
      refreshModalKanbanyConflictAlert();
      alert(kbConflict.errors.join('\n'));
      return;
    }
    if (!validateDriverCnhOrAlert(motId, checkVehicle)) return;

    syncCavaloAndDriverOnAssign(v, chosenCavaloId, motId);
    if (v.categoria === 'Carreta') {
      v.cavaloId = chosenCavaloId;
      if (v.bitremPosicao === 'B1') v.bitremParId = bitremParId;
    }
    v.motoristaId = motId;
    if (!v.carga) v.carga = {};
    v.carga.destino = document.getElementById('f-destino').value.trim();
    v.carga.saidaEm = formatNow();
    v.carga.saidaTimestamp = new Date().toISOString();
    v.carga.retornoObs = '';
    v.localAtual = 'Em trânsito';
    v.status = 'em_viagem';
    ensureUnitTelemetry(v, 'veiculo', true);
    showToast(`${v.categoria} ${v.placa} colocada Em Viagem!`);
  } else if (type === 'novo_veiculo' || type === 'novo_carreta') {
    const placa = document.getElementById('f-placa').value.trim().toUpperCase();
    const categoria = type === 'novo_carreta' ? 'Carreta' : document.getElementById('f-categoria').value;
    const tipoBau = document.getElementById('f-tipo-bau')?.value || 'Baú Convencional';
    const bitremPosicao = categoria === 'Carreta' ? (document.getElementById('f-bitrem-pos')?.value || '') : '';
    const newVeh = {
      id: genId('v'),
      categoria,
      tipoBau,
      bitremPosicao,
      bitremParId: null,
      subtipo: document.getElementById('f-subtipo').value.trim(),
      placa,
      status: 'vazia',
      localAtual: document.getElementById('f-local').value.trim(),
      docVencimento: document.getElementById('f-doc-venc').value || '',
      manutencao: false,
      manutencaoDesde: null,
      ultimaManutencaoEm: null,
      solicitacaoManutencao: null,
      manutencaoAtiva: null,
      historicoManutencao: [],
      obs: '',
      cavaloId: null,
      motoristaId: null,
      carga: null
    };
    newVeh.gr = normalizeVehicleGr(null, newVeh, 'veiculo');
    state.veiculosCarga.unshift(newVeh);
    showToast(`${categoria} ${placa} cadastrado!`);
  } else if (type === 'editar_veiculo') {
    const v = getVehicleById(targetId);
    if (!v) return;
    v.placa = document.getElementById('f-placa').value.trim().toUpperCase();
    v.subtipo = document.getElementById('f-subtipo').value.trim();
    v.docVencimento = document.getElementById('f-doc-venc').value || '';
    v.obs = document.getElementById('f-obs').value.trim();
    v.tipoBau = document.getElementById('f-tipo-bau')?.value || v.tipoBau || 'Baú Convencional';
    if (v.categoria === 'Carreta') {
      v.bitremPosicao = document.getElementById('f-bitrem-pos')?.value || '';
      if (v.bitremPosicao !== 'B1') v.bitremParId = null;
    }
    showToast(`${v.categoria} ${v.placa} atualizado!`);
  } else if (type === 'novo_motorista') {
    const nome = document.getElementById('f-nome').value.trim();
    const compData = document.getElementById('f-comp-data').value || '';
    const compDesc = document.getElementById('f-comp-desc').value.trim();
    const compromissos = compDesc ? [{ id: genId('cp'), data: compData, descricao: compDesc }] : [];

    const newDriver = {
      id: genId('m'),
      nome,
      cnh: document.getElementById('f-cnh').value,
      telefone: document.getElementById('f-telefone').value.trim(),
      status: 'disponivel',
      ultimaFolgaEm: new Date().toISOString(),
      folgaInicioEm: null,
      registrosTempo: [],
      compromissos,
      obs: document.getElementById('f-obs').value.trim()
    };
    newDriver.gr = normalizeDriverGr(null, newDriver);
    state.motoristas.unshift(newDriver);
    showToast(`Motorista ${nome} cadastrado!`);
  } else if (type === 'editar_motorista') {
    const m = getMotoristaById(targetId);
    if (!m) return;
    m.nome = document.getElementById('f-nome').value.trim();
    m.cnh = document.getElementById('f-cnh').value;
    m.telefone = document.getElementById('f-telefone').value.trim();
    const folgaYmd = document.getElementById('f-ultima-folga').value;
    if (folgaYmd) m.ultimaFolgaEm = new Date(folgaYmd + 'T08:00:00').toISOString();
    m.obs = document.getElementById('f-obs').value.trim();

    const newData = document.getElementById('f-new-comp-data')?.value || '';
    const newDesc = document.getElementById('f-new-comp-desc')?.value.trim() || '';
    if (newDesc) {
      if (!Array.isArray(m.compromissos)) m.compromissos = [];
      m.compromissos.push({ id: genId('cp'), data: newData, descricao: newDesc });
    }
    showToast(`Motorista ${m.nome} atualizado!`);
  } else if (type === 'atrelar_cavalo') {
    const m = getMotoristaById(targetId);
    const cavaloId = document.getElementById('f-cavalo-id').value;
    const c = getCavaloById(cavaloId);
    if (!m || !c) return;
    const kbConflict = getKanbanyConflictsForDispatch({
      vehicleId: '',
      cavaloId,
      motoristaId: m.id,
      bitremB2Id: '',
      excludeCargaId: ''
    });
    if (kbConflict.blocked) {
      refreshModalKanbanyConflictAlert();
      alert(kbConflict.errors.join('\n'));
      return;
    }
    if (!validateDriverCnhOrAlert(m.id, 'Cavalo')) return;
    detachDriverFromOtherUnits(m.id);
    c.motoristaId = m.id;
    showToast(`${m.nome} atrelado ao cavalo ${c.placa}!`);
  } else if (type === 'novo_cavalo') {
    const tipo = document.getElementById('f-tipo-motorizado').value;
    const placa = document.getElementById('f-placa').value.trim().toUpperCase();
    const modelo = document.getElementById('f-modelo').value.trim();
    const docVenc = document.getElementById('f-doc-venc').value || '';
    const especificacao = document.getElementById('f-cavalo-espec')?.value || 'Convencional';
    const detalhesPreparado = especificacao === 'Preparado' ? (document.getElementById('f-cavalo-detalhes')?.value.trim() || '') : '';
    const tipoBauMot = document.getElementById('f-tipo-bau-mot')?.value || 'Baú Convencional';

    if (tipo === 'Cavalo') {
      const newCav = {
        id: genId('cv'),
        placa,
        modelo,
        especificacao,
        detalhesPreparado,
        status: 'disponivel',
        docVencimento: docVenc,
        manutencaoDesde: null,
        ultimaManutencaoEm: null,
        solicitacaoManutencao: null,
        manutencaoAtiva: null,
        historicoManutencao: [],
        obs: ''
      };
      newCav.gr = normalizeVehicleGr(null, newCav, 'cavalo');
      state.cavalos.unshift(newCav);
      showToast(`Cavalo ${placa} cadastrado!`);
    } else {
      const newMotV = {
        id: genId('v'),
        categoria: tipo,
        tipoBau: tipoBauMot,
        bitremPosicao: '',
        bitremParId: null,
        subtipo: modelo,
        placa,
        status: 'vazia',
        localAtual: document.getElementById('f-local-motorizado').value.trim(),
        docVencimento: docVenc,
        manutencao: false,
        manutencaoDesde: null,
        ultimaManutencaoEm: null,
        solicitacaoManutencao: null,
        manutencaoAtiva: null,
        historicoManutencao: [],
        obs: '',
        cavaloId: null,
        motoristaId: null,
        carga: null
      };
      newMotV.gr = normalizeVehicleGr(null, newMotV, 'veiculo');
      state.veiculosCarga.unshift(newMotV);
      showToast(`${tipo} ${placa} cadastrado!`);
    }
  } else if (type === 'editar_cavalo') {
    const c = getCavaloById(targetId);
    if (!c) return;
    c.placa = document.getElementById('f-placa').value.trim().toUpperCase();
    c.modelo = document.getElementById('f-modelo').value.trim();
    c.especificacao = document.getElementById('f-cavalo-espec')?.value || 'Convencional';
    c.detalhesPreparado = c.especificacao === 'Preparado' ? (document.getElementById('f-cavalo-detalhes')?.value.trim() || '') : '';
    c.docVencimento = document.getElementById('f-doc-venc').value || '';
    c.obs = document.getElementById('f-obs').value.trim();
    showToast(`Cavalo ${c.placa} atualizado!`);
  } else if (type === 'confirmar_folga') {
    const m = getMotoristaById(targetId);
    if (!m) return;
    const login = getCurrentUser() || 'Operador';
    const obsFolga = document.getElementById('f-folga-obs').value.trim();

    const indoParaFolga = m.status !== 'folga';
    const nowIso = new Date().toISOString();
    m.status = indoParaFolga ? 'folga' : 'disponivel';
    if (indoParaFolga) {
      detachDriverFromOtherUnits(m.id);
      m.folgaInicioEm = nowIso;
    } else {
      const inicioEm = m.folgaInicioEm || m.ultimaFolgaEm || nowIso;
      recordDriverTimePeriod(m.id, {
        tipo: 'folga',
        inicioEm,
        fimEm: nowIso,
        encerramento: 'Retornou da folga',
        obs: obsFolga,
        registradoPor: login
      });
      m.ultimaFolgaEm = nowIso;
      m.folgaInicioEm = null;
    }

    recordHistorico({
      tipo: 'folga',
      acao: indoParaFolga ? 'Colocado em Folga' : 'Retornou da Folga',
      motorista: m.nome,
      obs: obsFolga
    });

    showToast(`${m.nome} ${indoParaFolga ? 'colocado em folga' : 'marcado como disponível'} por @${login}.`);
  } else if (type === 'confirmar_ferias') {
    const m = getMotoristaById(targetId);
    if (!m) return;
    const login = getCurrentUser() || 'Operador';
    const obsFerias = (document.getElementById('f-ferias-obs')?.value || '').trim();
    const prevRetorno = document.getElementById('f-ferias-fim')?.value || '';

    const indoParaFerias = m.status !== 'ferias';
    const nowIso = new Date().toISOString();
    m.status = indoParaFerias ? 'ferias' : 'disponivel';
    if (indoParaFerias) {
      detachDriverFromOtherUnits(m.id);
      m.folgaInicioEm = null;
      m.feriasInicioEm = nowIso;
      m.feriasFimPrevista = prevRetorno;
    } else {
      const inicioEm = m.feriasInicioEm || nowIso;
      recordDriverTimePeriod(m.id, {
        tipo: 'ferias',
        inicioEm,
        fimEm: nowIso,
        encerramento: 'Retornou das férias',
        obs: obsFerias,
        registradoPor: login
      });
      m.feriasInicioEm = null;
      m.feriasFimPrevista = '';
    }

    recordHistorico({
      tipo: 'ferias',
      acao: indoParaFerias ? 'Colocado em Férias' : 'Retornou das Férias',
      motorista: m.nome,
      obs: indoParaFerias && prevRetorno ? `Retorno previsto: ${formatDateBR(prevRetorno)}${obsFerias ? ' • ' + obsFerias : ''}` : obsFerias
    });

    showToast(`${m.nome} ${indoParaFerias ? 'colocado em férias' : 'marcado como disponível'} por @${login}.`);
  } else if (type === 'nova_solicitacao_especial') {
    if (!canEditSector('frota')) {
      showToast('Seu perfil não permite abrir solicitações operacionais.');
      return;
    }
    const motId = document.getElementById('f-se-motorista-id')?.value || '';
    const veicId = document.getElementById('f-se-veiculo-id')?.value || '';
    const urgencia = document.getElementById('f-se-urgencia')?.value || 'alta';
    const motivo = (document.getElementById('f-se-motivo')?.value || '').trim();
    const m = getMotoristaById(motId);
    if (!m) {
      alert('Selecione um motorista válido em folga ou férias.');
      return;
    }
    const eff = getEffectiveMotoristaStatus(m);
    if (eff !== 'folga' && eff !== 'ferias') {
      alert('Este motorista não está mais em Folga ou Férias.');
      return;
    }
    if (!motivo) {
      alert('Informe a justificativa operacional para a Gestão.');
      return;
    }
    const veh = veicId ? getVehicleById(veicId) : null;
    const veiculoLabel = veh ? formatVehicleSummary(veh) : '';
    const logged = getLoggedUser();
    if (!Array.isArray(state.solicitacoesEspeciais)) state.solicitacoesEspeciais = [];
    const seq = String(state.solicitacoesEspeciais.length + 1).padStart(3, '0');
    const numero = `SE-${new Date().getFullYear()}-${seq}`;

    state.solicitacoesEspeciais.unshift({
      id: genId('se'),
      numero,
      motoristaId: m.id,
      motoristaNome: m.nome,
      statusOrigem: eff === 'ferias' ? 'ferias' : 'folga',
      motivo,
      urgencia,
      veiculoId: veh ? veh.id : '',
      veiculoLabel,
      solicitadoEm: new Date().toISOString(),
      solicitadoPor: logged?.login || 'operador',
      solicitadoPorNome: logged?.nome || logged?.login || 'Operação',
      status: 'pendente',
      decididoEm: null,
      decididoPor: '',
      decisaoObs: ''
    });

    recordHistorico({
      tipo: 'especial',
      acao: `Solicitação Especial ${numero} Aberta`,
      motorista: m.nome,
      veiculo: veiculoLabel,
      obs: `${eff === 'ferias' ? 'Férias' : 'Folga'} • ${motivo}`
    });

    currentModule = 'frota';
    lastActiveModule = 'frota';
    currentView = 'solicitacoes_especiais';
    subpanelFilter = 'todos';
    showToast(`Solicitação ${numero} enviada para aprovação da Gestão!`);
  } else if (type === 'decidir_solicitacao_especial') {
    if (!canApproveGestao()) {
      showToast('Apenas Gestão Operacional ou Admin pode aprovar ou recusar solicitações especiais.');
      return;
    }
    const [decAction, seId] = String(targetId || '').split(':');
    const se = (state.solicitacoesEspeciais || []).find(x => x.id === seId);
    if (!se || se.status !== 'pendente') return;
    const isApprove = decAction === 'aprovar';
    const decisaoObs = (document.getElementById('f-se-decisao-obs')?.value || '').trim();
    if (!isApprove && !decisaoObs) {
      alert('Informe o motivo da recusa da Gestão.');
      return;
    }
    const login = getCurrentUser() || 'gestao';
    const nowIso = new Date().toISOString();

    se.status = isApprove ? 'aprovada' : 'recusada';
    se.decididoEm = nowIso;
    se.decididoPor = login;
    se.decisaoObs = decisaoObs;

    if (isApprove) {
      const m = getMotoristaById(se.motoristaId);
      if (m) {
        const effMot = getEffectiveMotoristaStatus(m);
        if (effMot === 'folga' || effMot === 'ferias') {
          const inicioEm = effMot === 'ferias'
            ? (m.feriasInicioEm || nowIso)
            : (m.folgaInicioEm || m.ultimaFolgaEm || nowIso);
          recordDriverTimePeriod(m.id, {
            tipo: effMot,
            inicioEm,
            fimEm: nowIso,
            encerramento: `Convocação especial aprovada (${se.numero})`,
            obs: decisaoObs || se.motivo,
            registradoPor: login
          });
          if (effMot === 'folga') m.ultimaFolgaEm = nowIso;
        }
        m.status = 'disponivel';
        m.folgaInicioEm = null;
        m.feriasInicioEm = null;
        m.feriasFimPrevista = '';
      }
      recordHistorico({
        tipo: 'especial',
        acao: `Solicitação ${se.numero} Aprovada pela Gestão`,
        motorista: se.motoristaNome,
        veiculo: se.veiculoLabel || '',
        obs: decisaoObs || se.motivo
      });
      showToast(`Solicitação ${se.numero} aprovada! ${se.motoristaNome} liberado como Disponível.`);
    } else {
      recordHistorico({
        tipo: 'especial',
        acao: `Solicitação ${se.numero} Recusada pela Gestão`,
        motorista: se.motoristaNome,
        veiculo: se.veiculoLabel || '',
        obs: decisaoObs
      });
      showToast(`Solicitação ${se.numero} recusada pela Gestão.`);
    }
  } else if (type === 'atualizar_doc') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) return;
    const novoVenc = document.getElementById('f-manut-doc-venc')?.value || '';
    unit.docVencimento = novoVenc;
    const label = getUnitLabel(unit, kind);
    recordHistorico({
      tipo: 'manutencao',
      acao: 'Documento Atualizado',
      veiculo: label,
      obs: novoVenc ? `Novo vencimento: ${formatDateBR(novoVenc)}` : 'Vencimento removido'
    });
    showToast(`Documento de ${label} atualizado!`);
  } else if (type === 'enviar_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const tipoManutencao = readMaintTypeInput('f-env-tipo', 'f-env-tipo-custom', 'Corretiva');
    const motivo = (document.getElementById('f-env-motivo')?.value || '').trim();
    const prazoConclusao = document.getElementById('f-env-prazo')?.value || '';
    const servicosText = document.getElementById('f-env-servicos')?.value || '';
    if (!motivo) {
      alert('Informe o motivo ou ocorrência para enviar para manutenção.');
      return;
    }
    const unit = getFleetUnit(kind, id);
    const req = unit?.solicitacaoManutencao;
    let servicos = parseServicesLines(servicosText);
    if (req && Array.isArray(req.servicos) && req.servicos.length) {
      const existingByDesc = new Map(req.servicos.map(s => [s.descricao.toLowerCase(), s]));
      servicos = servicos.map(s => existingByDesc.get(s.descricao.toLowerCase()) || s);
    }
    closeModal();
    enterMaintenance(kind, id, { tipoManutencao, motivo, prazoConclusao, servicos });
    return;
  } else if (type === 'editar_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    const wf = getMaintenanceWorkflowTarget(unit, kind);
    if (!unit || !wf) return;
    const tipoManutencao = readMaintTypeInput('f-edit-mnt-tipo', 'f-edit-mnt-tipo-custom', 'Corretiva');
    const motivo = (document.getElementById('f-edit-mnt-motivo')?.value || '').trim();
    const urgencia = document.getElementById('f-edit-mnt-urgencia')?.value || 'media';
    const prazoConclusao = document.getElementById('f-edit-mnt-prazo')?.value || '';
    if (!motivo) {
      alert('Informe o motivo ou descrição da manutenção.');
      return;
    }
    wf.target.tipoManutencao = tipoManutencao;
    wf.target.motivo = motivo;
    wf.target.urgencia = urgencia;
    wf.target.prazoConclusao = prazoConclusao;
    showToast(`Tipo e dados da manutenção de ${getUnitLabel(unit, kind)} atualizados!`);
  } else if (type === 'solicitar_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) return;
    const dataVal = document.getElementById('f-sol-data')?.value || ymdFromNow(0);
    const prazoVal = document.getElementById('f-sol-prazo')?.value || '';
    const tipoManutencao = readMaintTypeInput('f-sol-tipo', 'f-sol-tipo-custom', 'Corretiva');
    const urgencia = document.getElementById('f-sol-urgencia')?.value || 'media';
    const motivo = (document.getElementById('f-sol-motivo')?.value || '').trim();
    const svcsText = document.getElementById('f-sol-servicos')?.value || '';
    if (!motivo) {
      alert('Informe o motivo ou resumo da manutenção.');
      return;
    }

    const todayStr = ymdFromNow(0);
    const dataSolicitacaoEm = dataVal === todayStr
      ? new Date().toISOString()
      : new Date(`${dataVal}T08:00:00`).toISOString();

    const existingReq = unit.solicitacaoManutencao;
    const isUpdate = Boolean(existingReq);
    let servicos = parseServicesLines(svcsText);
    if (existingReq && Array.isArray(existingReq.servicos) && existingReq.servicos.length) {
      const existingByDesc = new Map(existingReq.servicos.map(s => [s.descricao.toLowerCase(), s]));
      servicos = servicos.map(s => existingByDesc.get(s.descricao.toLowerCase()) || s);
    }

    unit.solicitacaoManutencao = {
      id: existingReq?.id || genId('sol'),
      dataSolicitacaoEm,
      prazoConclusao: prazoVal,
      tipoManutencao,
      motivo,
      urgencia,
      servicos,
      solicitante: getCurrentUser() || 'Manutenção'
    };

    const label = getUnitLabel(unit, kind);
    recordHistorico({
      tipo: 'manutencao',
      acao: isUpdate ? 'Solicitação Atualizada' : 'Manutenção Solicitada',
      veiculo: label,
      obs: `[${tipoManutencao}] ${motivo} (Solicitada em ${formatDateBR(dataVal)}${prazoVal ? ` • Prazo prev. ${formatDateBR(prazoVal)}` : ''})`
    });
    showToast(`Solicitação para ${label} enviada com alerta ao Controle de Frota!`);
  } else if (type === 'concluir_manutencao') {
    const { kind, id } = parseUnitRef(targetId);
    const obsConclusao = (document.getElementById('f-concluir-obs')?.value || '').trim();
    closeModal();
    leaveMaintenance(kind, id, obsConclusao);
    return;
  } else if (type === 'gr_editar_motorista') {
    const m = getMotoristaById(targetId);
    if (!m) return;
    const gr = applyDriverGrFormFromModal(m);

    const r = getDriverGrReadiness(m);
    recordGrHistorico({
      tipo: 'ficha_motorista',
      acao: 'Ficha GR Atualizada',
      alvo: `Motorista ${m.nome}`,
      status: r.level,
      resumo: `${gr.gerenciadora}${gr.protocolo ? ` (${gr.protocolo})` : ''} • Pesquisa: ${r.pesq.shortText} • Tox: ${r.tox.shortText}`
    });
    showToast(`Ficha GR de ${m.nome} atualizada!`);
  } else if (type === 'gr_editar_veiculo') {
    const { kind, id } = parseUnitRef(targetId);
    const unit = getFleetUnit(kind, id);
    if (!unit) return;
    const gr = applyVehicleGrFormFromModal(unit, kind);

    const r = getVehicleGrReadiness(unit, kind);
    recordGrHistorico({
      tipo: 'ficha_veiculo',
      acao: 'Ficha GR Atualizada',
      alvo: getUnitLabel(unit, kind),
      status: r.level,
      resumo: `${gr.rastreadorPrincipal || 'Sem rastreador'} (${getGrSignalBadgeInfo(gr.sinalStatus).label}) • ${gr.tecnologias.length} tecnologias`
    });
    showToast(`Ficha GR de ${getUnitLabel(unit, kind)} atualizada!`);
  } else if (type === 'gr_ocorrencia') {
    const [rawKind, ...rest] = String(targetId || '').split(':');
    const id = rest.join(':');
    const isDriver = rawKind === 'motorista';
    const targetObj = isDriver ? getMotoristaById(id) : getFleetUnit(rawKind, id);
    if (!targetObj) return;
    const acao = (document.getElementById('f-gro-acao')?.value || '').trim();
    const novoStatus = document.getElementById('f-gro-status')?.value || 'pendente';
    const resumo = (document.getElementById('f-gro-resumo')?.value || '').trim();
    if (!acao || !resumo) {
      alert('Preencha o tipo de registro e a descrição da ocorrência GR.');
      return;
    }
    if (isDriver) {
      targetObj.gr = normalizeDriverGr(targetObj.gr, targetObj);
      targetObj.gr.status = novoStatus;
    } else {
      targetObj.gr = normalizeVehicleGr(targetObj.gr, targetObj, rawKind);
      targetObj.gr.status = novoStatus;
    }
    const alvoLabel = isDriver ? `Motorista ${targetObj.nome}` : getUnitLabel(targetObj, rawKind);
    recordGrHistorico({
      tipo: 'ocorrencia',
      acao,
      alvo: alvoLabel,
      status: novoStatus,
      resumo
    });
    showToast(`Ocorrência GR registrada para ${alvoLabel}!`);
  } else if (type === 'alterar_senha') {
    const logged = getLoggedUser();
    if (!logged) return;
    const novoNome = (document.getElementById('f-conta-nome')?.value || '').trim();
    const novaSenha = document.getElementById('f-nova-senha')?.value || '';
    const confirmaSenha = document.getElementById('f-confirma-senha')?.value || '';

    if (!novoNome) {
      alert('Informe o nome de exibição.');
      return;
    }
    if (novaSenha && novaSenha !== confirmaSenha) {
      alert('As senhas digitadas não conferem.');
      return;
    }
    if (isCloudActive() && novaSenha && novaSenha.length < 6) {
      alert('No modo nuvem Supabase, a nova senha deve ter no mínimo 6 caracteres.');
      return;
    }

    if (isCloudActive() && fcSbClient) {
      fcSbClient.from('perfis').update({ nome: novoNome }).eq('id', logged.id).then(async ({ error }) => {
        if (error) { alert(error.message); return; }
        cloudSession.perfil.nome = novoNome;
        if (novaSenha) {
          const { error: errPw } = await fcSbClient.auth.updateUser({ password: novaSenha });
          if (errPw) { alert(errPw.message); return; }
        }
        await loadCloudCompanyData({ quiet: true });
        showToast(novaSenha ? 'Perfil e senha atualizados na nuvem!' : 'Nome atualizado na nuvem!');
      });
      closeModal();
      return;
    }

    logged.nome = novoNome;
    if (novaSenha) {
      logged.senha = novaSenha;
      showToast('Configurações e nova senha salvas com sucesso!');
    } else {
      showToast('Configurações da conta atualizadas!');
    }
  } else if (type === 'novo_login' || type === 'editar_login') {
    const isEdit = type === 'editar_login';
    const nome = document.getElementById('f-user-nome').value.trim();
    const login = document.getElementById('f-user-login').value.trim().toLowerCase();
    const senha = document.getElementById('f-user-senha')?.value || '';
    const perfil = document.getElementById('f-user-perfil').value;

    if (isCloudActive() && fcSbClient) {
      const cpf = (document.getElementById('f-user-cpf')?.value || '').trim();
      if (isEdit) {
        fcSbClient.rpc('atualizar_perfil_frota_membro', {
          p_perfil_id: targetId,
          p_frota_perfil: perfil,
          p_ativo: true
        }).then(async ({ error }) => {
          if (error) { alert(error.message); return; }
          await loadCloudCompanyData({ quiet: true });
          showToast('Perfil setorial atualizado na nuvem!');
        });
      } else {
        fcSbClient.rpc('criar_convite_frota', {
          p_email: login,
          p_nome: nome,
          p_cpf: cpf,
          p_frota_perfil: perfil
        }).then(async ({ error }) => {
          if (error) { alert(error.message); return; }
          await loadCloudCompanyData({ quiet: true });
          showToast(`Convite criado para ${login}! Envie o código ${cloudSession.empresa?.codigo_convite || ''}.`);
        });
      }
      closeModal();
      return;
    }

    const empresaId = isMaster() ? document.getElementById('f-user-empresa').value : getCurrentEmpresa().id;

    const duplicate = platformState.usuarios.find(x => x.login.toLowerCase() === login && (!isEdit || x.id !== targetId));
    if (duplicate) {
      alert('Já existe um usuário com esse login.');
      return;
    }

    if (isEdit) {
      const u = platformState.usuarios.find(x => x.id === targetId);
      if (!u) return;
      u.nome = nome;
      u.login = login;
      if (senha) u.senha = senha;
      u.perfil = perfil;
      u.empresaId = empresaId;
      showToast(`Login @${login} atualizado!`);
    } else {
      platformState.usuarios.push({
        id: genId('u'),
        empresaId,
        nome,
        login,
        senha,
        perfil,
        ativo: true
      });
      showToast(`Login @${login} criado!`);
    }
  } else if (type === 'nova_empresa') {
    const empNome = document.getElementById('f-emp-nome').value.trim();
    const empCnpj = document.getElementById('f-emp-cnpj').value.trim();
    const admNome = document.getElementById('f-emp-admin-nome').value.trim();
    const admLogin = document.getElementById('f-emp-admin-login').value.trim().toLowerCase();
    const admSenha = document.getElementById('f-emp-admin-senha').value;

    if (platformState.usuarios.some(x => x.login.toLowerCase() === admLogin)) {
      alert('Já existe um usuário com esse login.');
      return;
    }

    const newEmpId = genId('emp');
    platformState.empresas.push({
      id: newEmpId,
      nome: empNome,
      cnpj: empCnpj,
      ativa: true,
      dados: {
        updatedAt: new Date().toISOString(),
        motoristas: [],
        cavalos: [],
        veiculosCarga: [],
        fornecedores: [],
        compras: [],
        solicitacoesEspeciais: [],
        historico: [],
        grHistorico: [],
        comprasHistorico: []
      }
    });
    platformState.usuarios.push({
      id: genId('u'),
      empresaId: newEmpId,
      nome: admNome,
      login: admLogin,
      senha: admSenha,
      perfil: 'admin',
      ativo: true
    });
    showToast(`Empresa "${empNome}" e login @${admLogin} criados!`);
  } else if (type === 'solicitar_compra') {
    if (!requireSectorAccess('compras_solicitar', 'solicitar compra de peças')) return;
    const unitRef = document.getElementById('f-cmp-unit')?.value || 'estoque:geral';
    const servicoId = document.getElementById('f-cmp-serv')?.value || '';
    const item = (document.getElementById('f-cmp-item')?.value || '').trim();
    const categoriaPeca = (document.getElementById('f-cmp-cat')?.value || '').trim() || 'Peças Gerais';
    const quantidade = Math.max(1, Number(document.getElementById('f-cmp-qtd')?.value || 1));
    const unidade = (document.getElementById('f-cmp-un')?.value || '').trim() || 'Un';
    const urgencia = document.getElementById('f-cmp-urg')?.value || 'normal';
    const previsaoEntrega = document.getElementById('f-cmp-prev')?.value || '';
    const obs = (document.getElementById('f-cmp-obs')?.value || '').trim();

    if (!item) {
      alert('Descreva a peça ou material solicitado.');
      return;
    }

    let kind = 'estoque';
    let unitId = '';
    let placaLabel = 'Estoque Geral / Oficina';
    let servicoDesc = '';
    if (unitRef !== 'estoque:geral') {
      const parsed = parseUnitRef(unitRef);
      const unit = getFleetUnit(parsed.kind, parsed.id);
      if (unit) {
        kind = parsed.kind;
        unitId = unit.id;
        placaLabel = getUnitLabel(unit, kind);
        if (servicoId) {
          const wf = getMaintenanceWorkflowTarget(unit, kind);
          const sObj = (wf?.target?.servicos || []).find(s => s.id === servicoId);
          if (sObj) servicoDesc = sObj.descricao;
        }
      }
    }

    if (!Array.isArray(state.compras)) state.compras = [];
    const numero = generateNextOcNumber();
    state.compras.unshift({
      id: genId('cmp'),
      numero,
      kind,
      unitId,
      placaLabel,
      servicoId,
      servicoDesc,
      item,
      categoriaPeca,
      quantidade,
      unidade,
      urgencia,
      status: 'solicitada',
      solicitadaEm: new Date().toISOString(),
      solicitadoPor: getCurrentUser() || 'manutencao',
      cotacoes: [],
      fornecedorId: '',
      fornecedorNome: '',
      valorAprovado: 0,
      aprovadaEm: null,
      aprovadaPor: '',
      transitoEm: null,
      previsaoEntrega,
      entregueEm: null,
      recebidoPor: '',
      nfNumero: '',
      obs
    });

    recordComprasHistorico({
      tipo: 'solicitacao',
      acao: 'Peça Solicitada',
      numero,
      alvo: placaLabel,
      valor: 0,
      fornecedor: '',
      resumo: `${item} (${quantidade} ${unidade}) • Urgência: ${getComprasUrgencyInfo(urgencia).label}`
    });
    showToast(`Solicitação ${numero} enviada para Compras!`);
  } else if (type === 'compras_aprovar') {
    if (!requireSectorAccess('compras', 'aprovar pedido e emitir OC')) return;
    const c = getCompraById(targetId);
    if (!c) return;
    const srcVal = document.getElementById('f-cmpa-source')?.value || '';
    const customForn = (document.getElementById('f-cmpa-forn-custom')?.value || '').trim();
    const valorAprovado = Math.max(0, Number(document.getElementById('f-cmpa-val')?.value || 0));
    const previsaoEntrega = document.getElementById('f-cmpa-prev')?.value || '';
    const obs = (document.getElementById('f-cmpa-obs')?.value || '').trim();

    let fornecedorId = c.fornecedorId || '';
    let fornecedorNome = customForn || c.fornecedorNome || '';
    if (srcVal.startsWith('cot:')) {
      const cotId = srcVal.slice(4);
      (c.cotacoes || []).forEach(q => {
        q.escolhida = q.id === cotId;
        if (q.escolhida) {
          fornecedorId = q.fornecedorId || '';
          fornecedorNome = q.fornecedorNome;
        }
      });
    } else if (srcVal.startsWith('forn:')) {
      const f = getFornecedorById(srcVal.slice(5));
      if (f) {
        fornecedorId = f.id;
        fornecedorNome = f.nome;
      }
    }

    if (!fornecedorNome || valorAprovado <= 0) {
      alert('Informe o fornecedor vencedor e o valor total aprovado.');
      return;
    }

    c.fornecedorId = fornecedorId;
    c.fornecedorNome = fornecedorNome;
    c.valorAprovado = valorAprovado;
    c.previsaoEntrega = previsaoEntrega;
    c.obs = obs;
    c.status = 'aprovada';
    c.aprovadaEm = new Date().toISOString();
    c.aprovadaPor = getCurrentUser() || 'compras';

    recordComprasHistorico({
      tipo: 'aprovacao',
      acao: 'OC Aprovada / Emitida',
      numero: c.numero,
      alvo: c.placaLabel,
      valor: valorAprovado,
      fornecedor: fornecedorNome,
      resumo: `${c.item} • Prev. ${previsaoEntrega ? formatDateBR(previsaoEntrega) : 'a definir'}`
    });
    showToast(`${c.numero} aprovada para ${fornecedorNome} (${formatCurrencyBRL(valorAprovado)})!`);
  } else if (type === 'compras_transito') {
    if (!requireSectorAccess('compras', 'marcar pedido em trânsito')) return;
    const c = getCompraById(targetId);
    if (!c) return;
    const nf = (document.getElementById('f-cmpt-nf')?.value || '').trim();
    const prev = document.getElementById('f-cmpt-prev')?.value || '';
    const obs = (document.getElementById('f-cmpt-obs')?.value || '').trim();

    c.nfNumero = nf;
    c.previsaoEntrega = prev;
    if (obs) c.obs = obs;
    c.status = 'transito';
    c.transitoEm = new Date().toISOString();

    recordComprasHistorico({
      tipo: 'transito',
      acao: 'Pedido em Trânsito',
      numero: c.numero,
      alvo: c.placaLabel,
      valor: c.valorAprovado || getCompraEstimatedValue(c),
      fornecedor: c.fornecedorNome,
      resumo: `${nf ? nf + ' • ' : ''}${c.item} • Prev. ${prev ? formatDateBR(prev) : '—'}`
    });
    showToast(`${c.numero} marcada como Em Trânsito!`);
  } else if (type === 'compras_receber') {
    if (!requireSectorAccess('compras_receber', 'confirmar entrega na oficina')) return;
    const c = getCompraById(targetId);
    if (!c) return;
    const nf = (document.getElementById('f-cmpr-nf')?.value || '').trim();
    const rec = (document.getElementById('f-cmpr-rec')?.value || '').trim() || 'Oficina';
    const obs = (document.getElementById('f-cmpr-obs')?.value || '').trim();
    const aprovarSvc = Boolean(document.getElementById('f-cmpr-svc-ok')?.checked);

    if (!nf) {
      alert('Informe o número da Nota Fiscal de entrada.');
      return;
    }

    c.nfNumero = nf;
    c.recebidoPor = rec;
    if (obs) c.obs = obs;
    c.status = 'entregue';
    c.entregueEm = new Date().toISOString();
    if (!c.valorAprovado) c.valorAprovado = getCompraEstimatedValue(c);

    if (aprovarSvc && c.servicoId && c.kind && c.unitId && c.kind !== 'estoque') {
      const unit = getFleetUnit(c.kind, c.unitId);
      const activeMnt = unit?.manutencaoAtiva;
      const svc = activeMnt?.servicos?.find(s => s.id === c.servicoId);
      if (svc && !svc.aprovado) {
        svc.aprovado = true;
        svc.aprovadoEm = new Date().toISOString();
        svc.aprovadoPor = getCurrentUser() || rec;
      }
    }

    recordComprasHistorico({
      tipo: 'entrega',
      acao: 'Peça Entregue na Oficina',
      numero: c.numero,
      alvo: c.placaLabel,
      valor: c.valorAprovado || 0,
      fornecedor: c.fornecedorNome,
      resumo: `${nf} • Rec.: ${rec}${aprovarSvc ? ' • Serviço oficina aprovado' : ''}`
    });
    showToast(`Entrega de ${c.numero} confirmada! Peça liberada para a oficina.`);
  } else if (type === 'novo_fornecedor' || type === 'editar_fornecedor') {
    if (!requireSectorAccess('compras', 'gerenciar fornecedores')) return;
    const isEdit = type === 'editar_fornecedor';
    const nome = (document.getElementById('f-forn-nome')?.value || '').trim();
    const cnpj = (document.getElementById('f-forn-cnpj')?.value || '').trim();
    const categoria = (document.getElementById('f-forn-cat')?.value || '').trim() || 'Peças Gerais';
    const prazoPadraoDias = Math.max(0, Number(document.getElementById('f-forn-prazo')?.value ?? 2));
    const contato = (document.getElementById('f-forn-contato')?.value || '').trim();
    const telefone = (document.getElementById('f-forn-tel')?.value || '').trim();
    const obs = (document.getElementById('f-forn-obs')?.value || '').trim();

    if (!nome) {
      alert('Informe o nome do fornecedor.');
      return;
    }
    if (!Array.isArray(state.fornecedores)) state.fornecedores = [];
    if (isEdit) {
      const f = getFornecedorById(targetId);
      if (!f) return;
      Object.assign(f, { nome, cnpj, categoria, prazoPadraoDias, contato, telefone, obs });
      showToast(`Fornecedor ${nome} atualizado!`);
    } else {
      state.fornecedores.unshift({ id: genId('forn'), nome, cnpj, categoria, prazoPadraoDias, contato, telefone, obs });
      showToast(`Fornecedor ${nome} cadastrado!`);
    }
  } else if (type === 'kanbany_bridge') {
    closeModal();
    return;
  }

  closeModal();
  saveState();
  renderAll();
}

// Inicialização
document.addEventListener('click', closeAllCardMenus);
syncSidebarCollapsedUI();
applyAuthVisibility();
if (getLoggedUser()) {
  renderAll();
}
syncFromServer(true);
initKanbanyBridge();
initSupabaseAuthOnBoot();
setInterval(() => {
  syncFromServer(false);
  if (!isCloudActive()) syncKanbanyBridge(false);
}, 4000);
setInterval(() => tickTelemetryAutoLoop(), 4000);
setInterval(() => {
  if (!activeModal && getLoggedUser() && !document.activeElement?.classList?.contains('search-input')) {
    renderAll();
  }
}, 60000);
