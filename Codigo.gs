/**
 * Painel de Matrículas — Servidor (Google Apps Script)
 * ---------------------------------------------------------------------------
 * Este arquivo vai no editor do Apps Script da planilha (Extensões > Apps Script),
 * junto com o arquivo HTML "Index" e o appsscript.json.
 *
 * O que ele faz:
 *   1) Serve o painel (Index.html) como Web App.
 *   2) Login (usuário/senha) e sessões com validade. Perfil MASTER e perfil USUÁRIO.
 *   3) Grava os dados do painel no Google Drive (pasta "PainelCenso_Dados"),
 *      no formato que o painel já espera (window.storage -> salvarParte/lerInfo/...).
 *   4) Cadastro de usuários, compartilhamentos de relatórios e auditoria de acessos,
 *      nas abas da própria planilha (Usuarios, Compartilhamentos, Acessos).
 *
 * Segurança em resumo:
 *   - Senhas nunca são guardadas: só hash com sal.
 *   - Toda função do servidor exige token de sessão válido.
 *   - Só o MASTER grava dados e administra. Usuários só LEEM compartilhamentos
 *     que foram liberados para eles, e os dados já foram filtrados antes de publicar.
 */

var CFG = {
  PASTA_DADOS: 'PainelCenso_Dados',
  SESSAO_SEG: 21600,        // 6 h (máximo do CacheService). Renova a cada uso.
  ITER_HASH: 200,
  MAX_TENTATIVAS: 5,        // erros de senha seguidos antes de bloquear
  BLOQUEIO_SEG: 900,        // 15 min
  MAX_LINHAS_LOG: 5000,
  ABAS: {
    usuarios: 'Usuarios',
    compart: 'Compartilhamentos',
    acessos: 'Acessos',
    solic: 'Solicitacoes'
  }
};

var COLS_USUARIOS = ['login', 'nome', 'email', 'papel', 'ativo', 'salt', 'hash', 'trocarSenha', 'criadoEm', 'ultimoAcesso'];
var COLS_COMPART = ['id', 'nome', 'descricao', 'modo', 'usuarios', 'config', 'ativo', 'expira', 'publicadoEm', 'bytes', 'resumo', 'criadoPor', 'criadoEm', 'atualizadoEm', 'codSalt', 'codHash'];
var COLS_ACESSOS = ['data', 'usuario', 'acao', 'detalhe'];
var COLS_SOLIC = ['id', 'nome', 'email', 'nota', 'salt', 'hash', 'criadoEm', 'status'];

/* =========================================================================
   ENTRADA
   ========================================================================= */
function doGet(e) {
  var out = HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Painel de Matrículas')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  // Ícone da aba do navegador: link direto (.png/.ico) definido em Administração > Identidade da rede.
  // Se não houver link, ou se ele falhar, o navegador usa o ícone padrão: nada quebra.
  try {
    var ic = apiMarca().icone;
    if (ic && iconeOk_(ic)) out.setFaviconUrl(ic);
  } catch (err) { /* ícone é opcional */ }
  return out;
}

/** Aceita só link direto https terminado em .png ou .ico (ex.: raw.githubusercontent.com/.../icone-512.png). */
function iconeOk_(u) {
  return /^https:\/\/[^\s"'<>]{4,290}\.(png|ico)(\?[^\s"'<>]*)?$/i.test(String(u || '').trim());
}

function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('Painel do Censo')
      .addItem('1. Instalar / preparar planilha', 'menuInstalar')
      .addItem('2. Definir (ou trocar) a senha do MASTER', 'menuDefinirSenhaMaster')
      .addItem('3. Mostrar endereço do painel', 'menuUrl')
      .addToUi();
  } catch (err) { /* sem interface (execução por gatilho) */ }
}

function menuInstalar() {
  var ui = SpreadsheetApp.getUi();
  instalar();
  ui.alert('Painel do Censo',
    'Planilha preparada.\n\nAgora você vai escolher a senha do MASTER (usuário: master).\n\n' +
    'Depois faça a implantação: Implantar > Nova implantação > Aplicativo da Web\n' +
    '(Executar como: Eu · Quem tem acesso: Qualquer pessoa).', ui.ButtonSet.OK);
  menuDefinirSenhaMaster();
}

function menuDefinirSenhaMaster() {
  var ui = SpreadsheetApp.getUi();
  for (var tent = 0; tent < 3; tent++) {
    var r = ui.prompt('Senha do MASTER',
      'Digite a senha que você quer usar (mínimo 6 caracteres).\nUsuário: master', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return;
    var senha = r.getResponseText();
    try {
      definirSenhaMaster_(senha);
      ui.alert('Pronto', 'Senha do MASTER definida. Entre no painel com o usuário "master" e a senha que você escolheu.', ui.ButtonSet.OK);
      return;
    } catch (e) { ui.alert('Senha inválida', String(e.message || e), ui.ButtonSet.OK); }
  }
}

function menuUrl() {
  var url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert('Endereço do painel',
    url ? url : 'Ainda não há implantação. Use Implantar > Nova implantação > Aplicativo da Web.',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

/** Prepara abas e pasta e cria o usuário MASTER sem senha. A senha é escolhida pelo dono da planilha. */
function instalar() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    aba_(CFG.ABAS.usuarios, COLS_USUARIOS);
    aba_(CFG.ABAS.compart, COLS_COMPART);
    aba_(CFG.ABAS.acessos, COLS_ACESSOS);
    pasta_();
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var temMaster = t.linhas.some(function (u) { return u.papel === 'master'; });
    if (!temMaster) {
      anexar_(CFG.ABAS.usuarios, COLS_USUARIOS, {
        login: 'master', nome: 'Administrador Master', email: '', papel: 'master', ativo: 'S',
        salt: '', hash: '', trocarSenha: 'N', criadoEm: agora_(), ultimoAcesso: ''
      });
      registrar_('sistema', 'instalacao', 'MASTER criado (aguardando senha)');
    }
    Logger.log('Instalação concluída. Abra a planilha e use o menu Painel do Censo > Definir (ou trocar) a senha do MASTER.');
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* =========================================================================
   UTILITÁRIOS DE PLANILHA
   ========================================================================= */
function planilha_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Este script precisa estar vinculado a uma planilha Google (Extensões > Apps Script).');
  return ss;
}

function aba_(nome, cols) {
  var ss = planilha_();
  var sh = ss.getSheetByName(nome);
  if (!sh) sh = ss.insertSheet(nome);
  if (sh.getLastRow() < 1 || String(sh.getRange(1, 1).getValue()) !== cols[0]) {
    // tudo como texto, para a planilha não "interpretar" datas e números
    sh.getRange(1, 1, Math.max(sh.getMaxRows(), 2), cols.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold').setBackground('#1c2130').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function lerTabela_(nome, cols) {
  var sh = aba_(nome, cols);
  var n = sh.getLastRow();
  var linhas = [];
  if (n > 1) {
    var vals = sh.getRange(2, 1, n - 1, cols.length).getValues();
    vals.forEach(function (v, i) {
      if (v[0] === '' || v[0] === null) return;
      var o = { _row: i + 2 };
      cols.forEach(function (c, j) { o[c] = (v[j] === null || v[j] === undefined) ? '' : String(v[j]); });
      linhas.push(o);
    });
  }
  return { sh: sh, linhas: linhas };
}

function paraLinha_(cols, obj) {
  return cols.map(function (c) { return obj[c] === undefined || obj[c] === null ? '' : String(obj[c]); });
}

function anexar_(nome, cols, obj) {
  var sh = aba_(nome, cols);
  var r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, cols.length).setNumberFormat('@').setValues([paraLinha_(cols, obj)]);
}

function gravarLinha_(nome, cols, obj) {
  var sh = aba_(nome, cols);
  sh.getRange(obj._row, 1, 1, cols.length).setNumberFormat('@').setValues([paraLinha_(cols, obj)]);
}

function apagarLinha_(nome, cols, obj) {
  aba_(nome, cols).deleteRow(obj._row);
}

function agora_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'America/Belem', "yyyy-MM-dd'T'HH:mm:ss");
}

function registrar_(usuario, acao, detalhe) {
  try {
    var sh = aba_(CFG.ABAS.acessos, COLS_ACESSOS);
    sh.appendRow([agora_(), usuario || '', acao || '', String(detalhe || '').slice(0, 500)]);
    var n = sh.getLastRow();
    if (n > CFG.MAX_LINHAS_LOG + 500) sh.deleteRows(2, n - CFG.MAX_LINHAS_LOG);
  } catch (e) { /* o log nunca pode derrubar a operação */ }
}

/* =========================================================================
   SENHAS E SESSÕES
   ========================================================================= */
function hash_(senha, salt) {
  var h = salt + '|' + senha;
  for (var i = 0; i < CFG.ITER_HASH; i++) {
    h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8));
  }
  return h;
}

function codigoAleatorio_() {
  var alf = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var s = '';
  for (var i = 0; i < 10; i++) { s += alf.charAt(Math.floor(Math.random() * alf.length)); if (i === 4) s += '-'; }
  return s;
}

function normLogin_(l) { return String(l || '').trim().toLowerCase(); }

function validarSenhaNova_(s) {
  s = String(s || '');
  if (s.length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
  if (/^(.)\1+$/.test(s) || ['123456', '1234567', '12345678', 'abcdef', 'senha1', 'qwerty'].indexOf(s.toLowerCase()) >= 0) {
    throw new Error('Essa senha é muito fácil de adivinhar. Escolha outra.');
  }
}

function criarSessao_(dados) {
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  CacheService.getScriptCache().put('s:' + token, JSON.stringify(dados), CFG.SESSAO_SEG);
  return token;
}

function sessao_(token) {
  if (!token) throw new Error('SESSAO_EXPIRADA');
  var cache = CacheService.getScriptCache();
  var raw = cache.get('s:' + token);
  if (!raw) throw new Error('SESSAO_EXPIRADA');
  cache.put('s:' + token, raw, CFG.SESSAO_SEG); // renova
  return JSON.parse(raw);
}

function exigirMaster_(token) {
  var s = sessao_(token);
  if (s.papel !== 'master') throw new Error('Acesso restrito ao MASTER.');
  return s;
}

function tentativas_(chave) {
  var c = CacheService.getScriptCache();
  var n = parseInt(c.get('t:' + chave) || '0', 10);
  return { n: n, bloqueado: n >= CFG.MAX_TENTATIVAS };
}
function falhou_(chave) {
  var c = CacheService.getScriptCache();
  var n = parseInt(c.get('t:' + chave) || '0', 10) + 1;
  c.put('t:' + chave, String(n), CFG.BLOQUEIO_SEG);
}
function limparFalhas_(chave) { CacheService.getScriptCache().remove('t:' + chave); }

function publico_(u) {
  return { login: u.login, nome: u.nome, email: u.email, papel: u.papel, ativo: u.ativo === 'S', trocarSenha: u.trocarSenha === 'S', pendente: !u.hash, ultimoAcesso: u.ultimoAcesso, criadoEm: u.criadoEm };
}

/** Define a senha do MASTER (somente o dono da planilha consegue chamar isto, pelo menu). */
function definirSenhaMaster_(senha) {
  validarSenhaNova_(senha);
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    aba_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var m = t.linhas.filter(function (u) { return u.login === 'master'; })[0] ||
      t.linhas.filter(function (u) { return u.papel === 'master'; })[0];
    var salt = Utilities.getUuid();
    if (!m) {
      anexar_(CFG.ABAS.usuarios, COLS_USUARIOS, {
        login: 'master', nome: 'Administrador Master', email: '', papel: 'master', ativo: 'S',
        salt: salt, hash: hash_(senha, salt), trocarSenha: 'N', criadoEm: agora_(), ultimoAcesso: ''
      });
    } else {
      m.salt = salt; m.hash = hash_(senha, salt); m.trocarSenha = 'N'; m.ativo = 'S';
      gravarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, m);
    }
    limparFalhas_('u:' + (m ? m.login : 'master'));
    registrar_('sistema', 'senha-master', 'Senha do MASTER definida pelo dono da planilha');
    return true;
  } finally { lock.releaseLock(); }
}

/* =========================================================================
   IDENTIDADE DA REDE (nome da secretaria e sigla do selo) — cada rede define a sua
   ========================================================================= */
function apiMarca() {
  var m = jsonSeguro_(PropertiesService.getScriptProperties().getProperty('MARCA') || '', null) || {};
  return { rede: String(m.rede || ''), sigla: String(m.sigla || ''), solicitacoes: m.solicitacoes === true, icone: String(m.icone || '') };
}

function admSalvarMarca(token, d) {
  var s = exigirMaster_(token);
  var rede = String((d && d.rede) || '').trim().slice(0, 90);
  var sigla = String((d && d.sigla) || '').trim().toUpperCase();
  if (sigla && !/^[A-Z0-9]{1,4}$/.test(sigla)) throw new Error('A sigla do selo deve ter de 1 a 4 letras ou números.');
  var solic = !!(d && d.solicitacoes);
  var icone = String((d && d.icone) || '').trim();
  if (icone && !iconeOk_(icone)) throw new Error('O link do ícone deve começar com https:// e terminar em .png ou .ico (link direto da imagem).');
  PropertiesService.getScriptProperties().setProperty('MARCA', JSON.stringify({ rede: rede, sigla: sigla, solicitacoes: solic, icone: icone }));
  registrar_(s.login, 'identidade', rede + ' [' + sigla + '] solicitações=' + (solic ? 'sim' : 'não') + (icone ? ' ícone=sim' : ''));
  return { rede: rede, sigla: sigla, solicitacoes: solic, icone: icone };
}

/* =========================================================================
   API — LOGIN
   ========================================================================= */

function apiStatus() {
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var ms = t.linhas.filter(function (u) { return u.papel === 'master'; });
    return { instalado: ms.length > 0, masterPendente: ms.length > 0 && ms.every(function (u) { return !u.hash; }) };
  } catch (e) { return { instalado: false, erro: String(e.message || e) }; }
}

function apiLogin(login, senha) {
  login = normLogin_(login); senha = String(senha || '');
  if (!login || !senha) return { ok: false, erro: 'Informe usuário e senha.' };
  var chave = 'u:' + login;
  if (tentativas_(chave).bloqueado) return { ok: false, erro: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' };
  var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
  var u = t.linhas.filter(function (x) { return x.login === login; })[0];
  if (u && u.ativo === 'S' && !u.hash) {
    if (u.papel === 'master') return { ok: false, erro: 'A senha do MASTER ainda não foi definida. No Google Planilhas, use o menu Painel do Censo > Definir (ou trocar) a senha do MASTER.' };
    return { ok: false, pendente: true, erro: 'Este usuário ainda não criou a senha. Use "Criar minha senha (primeiro acesso)".' };
  }
  if (!u || u.ativo !== 'S' || hash_(senha, u.salt) !== u.hash) {
    falhou_(chave);
    registrar_(login, 'login-falhou', '');
    return { ok: false, erro: 'Usuário ou senha inválidos.' };
  }
  limparFalhas_(chave);
  u.ultimoAcesso = agora_();
  gravarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, u);
  var token = criarSessao_({ login: u.login, nome: u.nome, papel: u.papel });
  registrar_(u.login, 'login', u.papel);
  return { ok: true, token: token, usuario: publico_(u) };
}

/** Primeiro acesso: a própria pessoa cria a senha, confirmando o e-mail que o MASTER cadastrou. */
function apiPrimeiroAcesso(login, email, senha) {
  login = normLogin_(login); email = String(email || '').trim().toLowerCase();
  if (!login || !email) return { ok: false, erro: 'Informe o usuário e o e-mail cadastrado.' };
  var chave = 'pa:' + login;
  if (tentativas_(chave).bloqueado) return { ok: false, erro: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' };
  try { validarSenhaNova_(senha); } catch (e) { return { ok: false, erro: e.message }; }
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var u = t.linhas.filter(function (x) { return x.login === login; })[0];
    var okEmail = u && u.email && String(u.email).trim().toLowerCase() === email;
    if (!u || u.ativo !== 'S' || u.papel === 'master' || u.hash || !okEmail) {
      falhou_(chave);
      registrar_(login, 'primeiro-acesso-falhou', '');
      return { ok: false, erro: 'Não foi possível criar a senha. Confira o usuário e o e-mail, ou peça ao administrador para liberar o primeiro acesso.' };
    }
    limparFalhas_(chave);
    u.salt = Utilities.getUuid(); u.hash = hash_(senha, u.salt); u.trocarSenha = 'N'; u.ultimoAcesso = agora_();
    gravarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, u);
    var token = criarSessao_({ login: u.login, nome: u.nome, papel: u.papel });
    registrar_(u.login, 'primeiro-acesso', 'senha criada pelo próprio usuário');
    return { ok: true, token: token, usuario: publico_(u) };
  } finally { lock.releaseLock(); }
}

function apiLoginCodigo(codigo) {
  codigo = String(codigo || '').trim().toUpperCase();
  if (codigo.length < 6) return { ok: false, erro: 'Informe o código de acesso.' };
  if (tentativas_('codigo').n >= 30) return { ok: false, erro: 'Muitas tentativas. Aguarde alguns minutos.' };
  var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
  var achado = t.linhas.filter(function (c) {
    return c.modo === 'codigo' && c.codSalt && c.codHash && hash_(codigo, c.codSalt) === c.codHash;
  })[0];
  if (!achado) { falhou_('codigo'); registrar_('(código)', 'codigo-falhou', ''); return { ok: false, erro: 'Código inválido.' }; }
  if (!compartDisponivel_(achado)) return { ok: false, erro: 'Este compartilhamento está pausado, vencido ou ainda sem dados publicados.' };
  var token = criarSessao_({ login: 'convidado', nome: 'Convidado', papel: 'convidado', compartId: achado.id });
  registrar_('(código)', 'login-codigo', achado.nome + ' [' + achado.id + ']');
  return { ok: true, token: token, usuario: { login: 'convidado', nome: 'Convidado', papel: 'convidado' } };
}

function apiSessao(token) {
  try {
    var s = sessao_(token);
    var u = { login: s.login, nome: s.nome, papel: s.papel };
    if (s.papel !== 'convidado') {
      var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
      var r = t.linhas.filter(function (x) { return x.login === s.login; })[0];
      if (!r || r.ativo !== 'S') return { ok: false };
      u = publico_(r);
    }
    return { ok: true, usuario: u };
  } catch (e) { return { ok: false }; }
}

function apiPing(token) { sessao_(token); return true; }

function apiSair(token) {
  try { var s = sessao_(token); registrar_(s.login, 'sair', ''); } catch (e) { }
  if (token) CacheService.getScriptCache().remove('s:' + token);
  return true;
}

function apiTrocarSenha(token, atual, nova) {
  var s = sessao_(token);
  if (s.papel === 'convidado') throw new Error('Convidados não têm senha.');
  validarSenhaNova_(nova);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var u = t.linhas.filter(function (x) { return x.login === s.login; })[0];
    if (!u) throw new Error('Usuário não encontrado.');
    if (hash_(String(atual || ''), u.salt) !== u.hash) throw new Error('A senha atual não confere.');
    u.salt = Utilities.getUuid(); u.hash = hash_(nova, u.salt); u.trocarSenha = 'N';
    gravarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, u);
    registrar_(u.login, 'trocou-senha', '');
    return true;
  } finally { lock.releaseLock(); }
}

function apiUrl(token) { sessao_(token); return ScriptApp.getService().getUrl() || ''; }

/* =========================================================================
   COMPARTILHAMENTOS — ACESSO DOS USUÁRIOS
   ========================================================================= */
function jsonSeguro_(txt, padrao) { try { return JSON.parse(txt); } catch (e) { return padrao; } }

function venceu_(c) {
  if (!c.expira) return false;
  var hoje = agora_().slice(0, 10);
  return c.expira < hoje;
}

function compartDisponivel_(c) {
  return c.ativo === 'S' && !venceu_(c) && !!c.publicadoEm;
}

function podeAcessar_(sess, c) {
  if (!compartDisponivel_(c)) return false;
  if (sess.papel === 'convidado') return c.modo === 'codigo' && sess.compartId === c.id;
  if (c.modo === 'todos') return true;
  if (c.modo === 'usuarios') return (jsonSeguro_(c.usuarios, []) || []).indexOf(sess.login) >= 0;
  return false;
}

function metaViewer_(c) {
  var cfg = jsonSeguro_(c.config, {}) || {};
  return {
    id: c.id, nome: c.nome, descricao: c.descricao, publicadoEm: c.publicadoEm, expira: c.expira,
    config: {
      abas: cfg.abas || [], relatorios: !!cfg.relatorios, imprimir: !!cfg.imprimir, exportar: !!cfg.exportar,
      mascararCpf: cfg.mascararCpf !== false, marcaDagua: cfg.marcaDagua !== false
    }
  };
}

function apiMinhasPastas(token) {
  var s = sessao_(token);
  var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
  return t.linhas.filter(function (c) { return podeAcessar_(s, c); }).map(metaViewer_);
}

function apiAbrirCompartilhamento(token, id) {
  var s = sessao_(token);
  var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
  var c = t.linhas.filter(function (x) { return x.id === id; })[0];
  if (!c || !podeAcessar_(s, c)) throw new Error('Você não tem acesso a este relatório.');
  registrar_(s.login, 'abriu', c.nome + ' [' + c.id + ']');
  return metaViewer_(c);
}

/* =========================================================================
   ARMAZENAMENTO EM DRIVE (interface usada pelo window.storage do painel)
   ========================================================================= */
function pasta_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('PASTA_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  var it = DriveApp.getFoldersByName(CFG.PASTA_DADOS);
  var p = it.hasNext() ? it.next() : DriveApp.createFolder(CFG.PASTA_DADOS);
  props.setProperty('PASTA_ID', p.getId());
  return p;
}

function chaveOk_(k) {
  k = String(k || '');
  if (!k || k.length > 200 || !/^[A-Za-z0-9_:\-\.\/]+$/.test(k) || k.indexOf('..') >= 0) throw new Error('Chave inválida.');
  return k;
}
function nomeArq_(k) { return chaveOk_(k).replace(/\//g, '__'); }

function arquivo_(nome) {
  var it = pasta_().getFilesByName(nome);
  return it.hasNext() ? it.next() : null;
}
function gravarArq_(nome, txt) {
  var f = arquivo_(nome);
  if (f) f.setContent(txt); else pasta_().createFile(nome, txt, MimeType.PLAIN_TEXT);
}
function apagarArq_(nome) {
  var it = pasta_().getFilesByName(nome);
  while (it.hasNext()) it.next().setTrashed(true);
}

/** Quem pode ler a chave: MASTER lê tudo; os demais só "share/<id>" liberado para eles. */
function podeLer_(sess, chave) {
  if (sess.papel === 'master') return true;
  var m = /^share\/([A-Za-z0-9_\-]+)$/.exec(chave);
  if (!m) return false;
  var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
  var c = t.linhas.filter(function (x) { return x.id === m[1]; })[0];
  return !!(c && podeAcessar_(sess, c));
}

function salvarParte(token, chave, i, total, texto) {
  exigirMaster_(token);
  var nome = nomeArq_(chave);
  i = Number(i); total = Number(total);
  if (!(i >= 0) || !(total >= 1) || i >= total) throw new Error('Parâmetros inválidos.');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    gravarArq_(nome + '.p' + i, String(texto));
    if (i === total - 1) {
      gravarArq_(nome + '.meta', JSON.stringify({ chave: chave, partes: total, em: Date.now() }));
      var k = total;           // remove sobras de uma gravação anterior maior
      while (arquivo_(nome + '.p' + k)) { apagarArq_(nome + '.p' + k); k++; }
    }
  } finally { lock.releaseLock(); }
  return true;
}

function lerInfo(token, chave, tam) {
  var s = sessao_(token);
  if (!podeLer_(s, chave)) throw new Error('Sem permissão para ler estes dados.');
  var f = arquivo_(nomeArq_(chave) + '.meta');
  if (!f) return { existe: false };
  var m = jsonSeguro_(f.getBlob().getDataAsString(), null);
  if (!m) return { existe: false };
  return { existe: true, partes: m.partes, em: m.em };
}

function lerParte(token, chave, i, tam) {
  var s = sessao_(token);
  if (!podeLer_(s, chave)) throw new Error('Sem permissão para ler estes dados.');
  var f = arquivo_(nomeArq_(chave) + '.p' + Number(i));
  if (!f) throw new Error('Parte não encontrada.');
  return f.getBlob().getDataAsString();
}

function apagarChave(token, chave) {
  exigirMaster_(token);
  var nome = nomeArq_(chave);
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    apagarArq_(nome + '.meta');
    var k = 0;
    while (arquivo_(nome + '.p' + k)) { apagarArq_(nome + '.p' + k); k++; }
  } finally { lock.releaseLock(); }
  return true;
}

function listarChaves(token, prefixo) {
  exigirMaster_(token);
  prefixo = String(prefixo || '');
  var out = [], it = pasta_().getFiles();
  while (it.hasNext()) {
    var f = it.next(), n = f.getName();
    if (/\.meta$/.test(n)) {
      var m = jsonSeguro_(f.getBlob().getDataAsString(), null);
      if (m && m.chave && m.chave.indexOf(prefixo) === 0) out.push(m.chave);
    }
  }
  return out;
}

/* =========================================================================
   ADMINISTRAÇÃO (somente MASTER) — USUÁRIOS
   ========================================================================= */
function admListarUsuarios(token) {
  exigirMaster_(token);
  return lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS).linhas.map(publico_);
}

/**
 * d = { login, nome, email, papel, ativo, senha? }
 * Sem "senha": a própria pessoa cria a senha no primeiro acesso (exige e-mail cadastrado).
 * Com "senha": o MASTER já define a senha e a pessoa entra direto.
 */
function admSalvarUsuario(token, d) {
  var s = exigirMaster_(token);
  var login = normLogin_(d.login);
  if (!/^[a-z0-9._@\-]{3,60}$/.test(login)) throw new Error('Usuário: use 3 a 60 caracteres (letras, números, ponto, hífen, @).');
  if (d.papel !== 'master' && d.papel !== 'usuario') throw new Error('Perfil inválido.');
  var nome = String(d.nome || '').trim();
  if (!nome) throw new Error('Informe o nome.');
  var email = String(d.email || '').trim();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('E-mail inválido.');
  var senha = d.senha ? String(d.senha) : '';
  if (senha) validarSenhaNova_(senha);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var u = t.linhas.filter(function (x) { return x.login === login; })[0];
    var pendente = false;
    if (!u) {
      if (!senha && !email) throw new Error('Informe o e-mail da pessoa (ela vai criar a própria senha) ou defina a senha agora.');
      if (!senha && d.papel === 'master') throw new Error('A senha de um MASTER precisa ser definida por você agora.');
      var salt = senha ? Utilities.getUuid() : '';
      pendente = !senha;
      anexar_(CFG.ABAS.usuarios, COLS_USUARIOS, {
        login: login, nome: nome, email: email, papel: d.papel, ativo: d.ativo === false ? 'N' : 'S',
        salt: salt, hash: senha ? hash_(senha, salt) : '', trocarSenha: 'N', criadoEm: agora_(), ultimoAcesso: ''
      });
      registrar_(s.login, 'criou-usuario', login + (pendente ? ' (aguarda primeiro acesso)' : ''));
    } else {
      var eraMaster = u.papel === 'master';
      var ativoNovo = d.ativo === false ? 'N' : 'S';
      if (eraMaster && (d.papel !== 'master' || ativoNovo === 'N')) {
        var outros = t.linhas.filter(function (x) { return x.papel === 'master' && x.ativo === 'S' && x.login !== login; });
        if (!outros.length) throw new Error('É preciso manter pelo menos um MASTER ativo.');
      }
      u.nome = nome; u.email = email; u.papel = d.papel; u.ativo = ativoNovo;
      if (senha) { u.salt = Utilities.getUuid(); u.hash = hash_(senha, u.salt); u.trocarSenha = 'N'; limparFalhas_('u:' + login); }
      gravarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, u);
      pendente = !u.hash;
      registrar_(s.login, 'editou-usuario', login);
    }
    return { ok: true, pendente: pendente };
  } finally { lock.releaseLock(); }
}

/**
 * Redefine a senha de um usuário. Com "senha": o MASTER define a nova senha agora.
 * Sem "senha": o usuário volta ao primeiro acesso e cria uma nova (exige e-mail cadastrado).
 */
function admRedefinirSenha(token, login, senha) {
  var s = exigirMaster_(token);
  login = normLogin_(login); senha = senha ? String(senha) : '';
  if (senha) validarSenhaNova_(senha);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var u = t.linhas.filter(function (x) { return x.login === login; })[0];
    if (!u) throw new Error('Usuário não encontrado.');
    if (!senha) {
      if (u.papel === 'master') throw new Error('Para o MASTER, defina a nova senha agora ou use o menu da planilha.');
      if (!u.email) throw new Error('Cadastre o e-mail do usuário (Editar) para liberar um novo primeiro acesso, ou defina a senha agora.');
      u.salt = ''; u.hash = '';
    } else { u.salt = Utilities.getUuid(); u.hash = hash_(senha, u.salt); }
    u.trocarSenha = 'N';
    gravarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, u);
    limparFalhas_('u:' + login); limparFalhas_('pa:' + login);
    registrar_(s.login, senha ? 'definiu-senha' : 'liberou-primeiro-acesso', login);
    return { pendente: !senha };
  } finally { lock.releaseLock(); }
}

function admExcluirUsuario(token, login) {
  var s = exigirMaster_(token);
  login = normLogin_(login);
  if (login === s.login) throw new Error('Você não pode excluir o próprio usuário.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var u = t.linhas.filter(function (x) { return x.login === login; })[0];
    if (!u) throw new Error('Usuário não encontrado.');
    if (u.papel === 'master') {
      var outros = t.linhas.filter(function (x) { return x.papel === 'master' && x.ativo === 'S' && x.login !== login; });
      if (!outros.length) throw new Error('É preciso manter pelo menos um MASTER ativo.');
    }
    apagarLinha_(CFG.ABAS.usuarios, COLS_USUARIOS, u);
    // remove o usuário das listas de compartilhamento
    var c = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
    c.linhas.forEach(function (x) {
      var lista = jsonSeguro_(x.usuarios, []) || [];
      var nova = lista.filter(function (l) { return l !== login; });
      if (nova.length !== lista.length) { x.usuarios = JSON.stringify(nova); gravarLinha_(CFG.ABAS.compart, COLS_COMPART, x); }
    });
    registrar_(s.login, 'excluiu-usuario', login);
    return true;
  } finally { lock.releaseLock(); }
}

/* =========================================================================
   ADMINISTRAÇÃO (somente MASTER) — COMPARTILHAMENTOS
   ========================================================================= */
function admView_(c) {
  return {
    id: c.id, nome: c.nome, descricao: c.descricao, modo: c.modo,
    usuarios: jsonSeguro_(c.usuarios, []) || [], config: jsonSeguro_(c.config, {}) || {},
    ativo: c.ativo === 'S', expira: c.expira, publicadoEm: c.publicadoEm, bytes: Number(c.bytes || 0),
    resumo: jsonSeguro_(c.resumo, null), criadoPor: c.criadoPor, criadoEm: c.criadoEm, atualizadoEm: c.atualizadoEm,
    vencido: venceu_(c), temCodigo: !!c.codHash
  };
}

function admListarCompart(token) {
  exigirMaster_(token);
  return lerTabela_(CFG.ABAS.compart, COLS_COMPART).linhas.map(admView_);
}

/**
 * d = { id?, nome, descricao, modo: 'usuarios'|'todos'|'codigo', usuarios:[], config:{...}, expira, ativo }
 * Devolve { id, codigo? }  (o código em texto só aparece nesta resposta)
 */
function admSalvarCompart(token, d) {
  var s = exigirMaster_(token);
  var nome = String(d.nome || '').trim();
  if (!nome) throw new Error('Dê um nome ao compartilhamento.');
  if (['usuarios', 'todos', 'codigo'].indexOf(d.modo) < 0) throw new Error('Forma de compartilhar inválida.');
  var cfg = d.config || {};
  if (!cfg.abas || !cfg.abas.length) if (!cfg.relatorios) throw new Error('Escolha ao menos uma aba ou os relatórios.');
  var expira = String(d.expira || '').trim();
  if (expira && !/^\d{4}-\d{2}-\d{2}$/.test(expira)) throw new Error('Data de validade inválida.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
    var c = d.id ? t.linhas.filter(function (x) { return x.id === d.id; })[0] : null;
    var codigo = null;
    var novo = !c;
    if (novo) {
      c = { id: 'c' + Utilities.getUuid().replace(/-/g, '').slice(0, 12), criadoPor: s.login, criadoEm: agora_(), publicadoEm: '', bytes: '', resumo: '', codSalt: '', codHash: '' };
    }
    c.nome = nome; c.descricao = String(d.descricao || '').trim(); c.modo = d.modo;
    c.usuarios = JSON.stringify(d.modo === 'usuarios' ? (d.usuarios || []).map(normLogin_) : []);
    c.config = JSON.stringify(cfg); c.expira = expira; c.ativo = d.ativo === false ? 'N' : 'S'; c.atualizadoEm = agora_();
    if (d.modo === 'codigo' && !c.codHash) {
      codigo = codigoAleatorio_(); c.codSalt = Utilities.getUuid(); c.codHash = hash_(codigo, c.codSalt);
    }
    if (d.modo !== 'codigo') { c.codSalt = ''; c.codHash = ''; }
    if (novo) anexar_(CFG.ABAS.compart, COLS_COMPART, c); else gravarLinha_(CFG.ABAS.compart, COLS_COMPART, c);
    registrar_(s.login, novo ? 'criou-compart' : 'editou-compart', nome + ' [' + c.id + ']');
    return { id: c.id, codigo: codigo };
  } finally { lock.releaseLock(); }
}

function admMarcarPublicado(token, id, bytes, resumo) {
  var s = exigirMaster_(token);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
    var c = t.linhas.filter(function (x) { return x.id === id; })[0];
    if (!c) throw new Error('Compartilhamento não encontrado.');
    c.publicadoEm = agora_(); c.bytes = String(bytes || 0); c.resumo = JSON.stringify(resumo || {}); c.atualizadoEm = agora_();
    gravarLinha_(CFG.ABAS.compart, COLS_COMPART, c);
    registrar_(s.login, 'publicou', c.nome + ' [' + c.id + '] ' + Math.round((bytes || 0) / 1024) + ' KB');
    return true;
  } finally { lock.releaseLock(); }
}

function admAlternarCompart(token, id, ativo) {
  var s = exigirMaster_(token);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
    var c = t.linhas.filter(function (x) { return x.id === id; })[0];
    if (!c) throw new Error('Compartilhamento não encontrado.');
    c.ativo = ativo ? 'S' : 'N'; c.atualizadoEm = agora_();
    gravarLinha_(CFG.ABAS.compart, COLS_COMPART, c);
    registrar_(s.login, ativo ? 'ativou-compart' : 'pausou-compart', c.nome + ' [' + c.id + ']');
    return true;
  } finally { lock.releaseLock(); }
}

function admRegerarCodigo(token, id) {
  var s = exigirMaster_(token);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
    var c = t.linhas.filter(function (x) { return x.id === id; })[0];
    if (!c || c.modo !== 'codigo') throw new Error('Este compartilhamento não usa código de acesso.');
    var codigo = codigoAleatorio_();
    c.codSalt = Utilities.getUuid(); c.codHash = hash_(codigo, c.codSalt); c.atualizadoEm = agora_();
    gravarLinha_(CFG.ABAS.compart, COLS_COMPART, c);
    registrar_(s.login, 'novo-codigo', c.nome + ' [' + c.id + ']');
    return { codigo: codigo };
  } finally { lock.releaseLock(); }
}

function admExcluirCompart(token, id) {
  var s = exigirMaster_(token);
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
    var c = t.linhas.filter(function (x) { return x.id === id; })[0];
    if (!c) throw new Error('Compartilhamento não encontrado.');
    apagarLinha_(CFG.ABAS.compart, COLS_COMPART, c);
    var nome = nomeArq_('share/' + id);
    apagarArq_(nome + '.meta');
    var k = 0; while (arquivo_(nome + '.p' + k)) { apagarArq_(nome + '.p' + k); k++; }
    registrar_(s.login, 'excluiu-compart', c.nome + ' [' + c.id + ']');
    return true;
  } finally { lock.releaseLock(); }
}

function admAcessos(token, limite) {
  exigirMaster_(token);
  var sh = aba_(CFG.ABAS.acessos, COLS_ACESSOS);
  var n = sh.getLastRow();
  if (n < 2) return [];
  limite = Math.min(Number(limite) || 200, 1000);
  var ini = Math.max(2, n - limite + 1);
  var vals = sh.getRange(ini, 1, n - ini + 1, 4).getValues();
  return vals.reverse().map(function (v) { return { data: String(v[0]), usuario: String(v[1]), acao: String(v[2]), detalhe: String(v[3]) }; });
}

/* =========================================================================
   UM ÚNICO LINK PARA TODOS: cadastro em lote e solicitações de acesso
   O endereço do sistema é o mesmo para todo mundo. Cada pessoa entra com o próprio
   usuário e vê somente o que o MASTER liberou para ela nos compartilhamentos.
   ========================================================================= */
function limite_(chave, max, seg) {
  var c = CacheService.getScriptCache();
  var n = parseInt(c.get('r:' + chave) || '0', 10);
  if (n >= max) return false;
  c.put('r:' + chave, String(n + 1), seg);
  return true;
}

function emailOk_(e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim()); }

function anexarVarios_(nome, cols, objs) {
  if (!objs.length) return;
  var sh = aba_(nome, cols);
  var r = sh.getLastRow() + 1;
  sh.getRange(r, 1, objs.length, cols.length).setNumberFormat('@')
    .setValues(objs.map(function (o) { return paraLinha_(cols, o); }));
}

/** Adiciona logins à lista de usuários de um compartilhamento (modo "usuarios"). */
function liberarEmCompart_(id, logins) {
  if (!id || !logins.length) return 0;
  var t = lerTabela_(CFG.ABAS.compart, COLS_COMPART);
  var c = t.linhas.filter(function (x) { return x.id === id; })[0];
  if (!c || c.modo !== 'usuarios') return 0;
  var lista = jsonSeguro_(c.usuarios, []) || [];
  var n = 0;
  logins.forEach(function (l) { if (lista.indexOf(l) < 0) { lista.push(l); n++; } });
  c.usuarios = JSON.stringify(lista); c.atualizadoEm = agora_();
  gravarLinha_(CFG.ABAS.compart, COLS_COMPART, c);
  return n;
}

/**
 * Cadastro em lote. "texto": uma pessoa por linha, no formato  usuário;nome;e-mail
 * (aceita ponto e vírgula, vírgula ou tabulação, inclusive colado do Excel).
 * Ninguém recebe senha: cada pessoa cria a própria no primeiro acesso.
 * "compartId" (opcional): já libera os novos usuários nesse compartilhamento.
 */
function admImportarUsuarios(token, texto, compartId) {
  var s = exigirMaster_(token);
  var linhas = String(texto || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l; });
  if (!linhas.length) throw new Error('Cole a lista de pessoas (uma por linha).');
  if (linhas.length > 400) throw new Error('Envie no máximo 400 linhas por vez.');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var t = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS);
    var existentes = {}; t.linhas.forEach(function (u) { existentes[u.login] = true; });
    var criar = [], criados = [], ignorados = [];
    linhas.forEach(function (l, i) {
      var p = l.split(/[;\t,]/).map(function (x) { return x.trim(); });
      if (i === 0 && /^login|^usu/i.test(p[0]) && !emailOk_(p[2])) return; // linha de cabeçalho
      var login = normLogin_(p[0]), nome = p[1] || '', email = p[2] || '';
      var motivo = '';
      if (!/^[a-z0-9._@\-]{3,60}$/.test(login)) motivo = 'usuário inválido';
      else if (!nome) motivo = 'falta o nome';
      else if (!emailOk_(email)) motivo = 'e-mail inválido ou ausente';
      else if (existentes[login]) motivo = 'usuário já existe';
      if (motivo) { ignorados.push({ linha: i + 1, texto: l.slice(0, 80), motivo: motivo }); return; }
      existentes[login] = true;
      criar.push({ login: login, nome: nome, email: email, papel: 'usuario', ativo: 'S', salt: '', hash: '', trocarSenha: 'N', criadoEm: agora_(), ultimoAcesso: '' });
      criados.push({ login: login, nome: nome, email: email });
    });
    anexarVarios_(CFG.ABAS.usuarios, COLS_USUARIOS, criar);
    var liberados = liberarEmCompart_(compartId, criados.map(function (c) { return c.login; }));
    registrar_(s.login, 'importou-usuarios', criados.length + ' criados, ' + ignorados.length + ' ignorados');
    return { criados: criados, ignorados: ignorados, liberados: liberados };
  } finally { lock.releaseLock(); }
}

/** Qualquer pessoa pode pedir acesso pelo link (se o MASTER ligou esta opção). */
function apiSolicitarAcesso(nome, email, nota, senha) {
  if (!apiMarca().solicitacoes) return { ok: false, erro: 'As solicitações de acesso estão desligadas. Procure o administrador.' };
  nome = String(nome || '').trim(); email = String(email || '').trim().toLowerCase(); nota = String(nota || '').trim().slice(0, 120);
  if (nome.length < 3) return { ok: false, erro: 'Informe o seu nome completo.' };
  if (!emailOk_(email)) return { ok: false, erro: 'Informe um e-mail válido.' };
  try { validarSenhaNova_(senha); } catch (e) { return { ok: false, erro: e.message }; }
  if (!limite_('sol-geral', 40, 600) || !limite_('sol-' + email, 3, 3600)) return { ok: false, erro: 'Muitas solicitações em pouco tempo. Tente novamente mais tarde.' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var us = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS).linhas;
    if (us.some(function (u) { return String(u.email).trim().toLowerCase() === email; }))
      return { ok: false, erro: 'Este e-mail já tem usuário. Use "Criar minha senha (primeiro acesso)" ou procure o administrador.' };
    var sl = lerTabela_(CFG.ABAS.solic, COLS_SOLIC).linhas;
    if (sl.some(function (x) { return x.status === 'pendente' && x.email === email; }))
      return { ok: false, erro: 'Já existe uma solicitação pendente com este e-mail. Aguarde a aprovação.' };
    var salt = Utilities.getUuid();
    anexar_(CFG.ABAS.solic, COLS_SOLIC, { id: 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), nome: nome, email: email, nota: nota, salt: salt, hash: hash_(senha, salt), criadoEm: agora_(), status: 'pendente' });
    registrar_('(visitante)', 'solicitou-acesso', nome + ' <' + email + '>');
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function admListarSolicitacoes(token) {
  exigirMaster_(token);
  return lerTabela_(CFG.ABAS.solic, COLS_SOLIC).linhas.filter(function (x) { return x.status === 'pendente'; })
    .map(function (x) { return { id: x.id, nome: x.nome, email: x.email, nota: x.nota, criadoEm: x.criadoEm }; });
}

/** Aprova: cria o usuário com a senha que a própria pessoa escolheu e libera nos compartilhamentos marcados. */
function admAprovarSolicitacao(token, id, login, compartIds) {
  var s = exigirMaster_(token);
  login = normLogin_(login);
  if (!/^[a-z0-9._@\-]{3,60}$/.test(login)) throw new Error('Usuário: use 3 a 60 caracteres (letras, números, ponto, hífen, @).');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sol = lerTabela_(CFG.ABAS.solic, COLS_SOLIC).linhas.filter(function (x) { return x.id === id && x.status === 'pendente'; })[0];
    if (!sol) throw new Error('Solicitação não encontrada (talvez já tenha sido tratada).');
    var us = lerTabela_(CFG.ABAS.usuarios, COLS_USUARIOS).linhas;
    if (us.some(function (u) { return u.login === login; })) throw new Error('Esse usuário já existe. Escolha outro nome de usuário.');
    anexar_(CFG.ABAS.usuarios, COLS_USUARIOS, { login: login, nome: sol.nome, email: sol.email, papel: 'usuario', ativo: 'S', salt: sol.salt, hash: sol.hash, trocarSenha: 'N', criadoEm: agora_(), ultimoAcesso: '' });
    sol.status = 'aprovada'; sol.salt = ''; sol.hash = '';
    gravarLinha_(CFG.ABAS.solic, COLS_SOLIC, sol);
    var lib = 0; (compartIds || []).forEach(function (cid) { lib += liberarEmCompart_(cid, [login]); });
    registrar_(s.login, 'aprovou-acesso', login + ' (' + sol.email + ') · ' + lib + ' compartilhamento(s)');
    return { login: login, liberados: lib };
  } finally { lock.releaseLock(); }
}

function admRecusarSolicitacao(token, id) {
  var s = exigirMaster_(token);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sol = lerTabela_(CFG.ABAS.solic, COLS_SOLIC).linhas.filter(function (x) { return x.id === id && x.status === 'pendente'; })[0];
    if (!sol) throw new Error('Solicitação não encontrada.');
    sol.status = 'recusada'; sol.salt = ''; sol.hash = '';
    gravarLinha_(CFG.ABAS.solic, COLS_SOLIC, sol);
    registrar_(s.login, 'recusou-acesso', sol.email);
    return true;
  } finally { lock.releaseLock(); }
}
