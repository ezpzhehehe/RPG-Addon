import { MSG } from "./mensagens.js";
const KEYS_MSG = Object.keys(MSG); // a ordem define o id numérico da mensagem no painel
import { world, system, InputButton, ButtonState, InputPermissionCategory, HudVisibility, HudElement } from "@minecraft/server";

// ===== Regras do projeto =====
const ITEM_ID = "rpg:grimorio";
const PROP = "rpg:dados";
const NIVEIS_POR_PONTO = 10; // 10 níveis de XP do Minecraft = 1 ponto de status
const MAX_PTS = 100;         // máximo por atributo
const PTS_ETAPA = 20;        // a cada 20 pontos libera uma etapa
const ETAPAS = 5;
const TOKEN = "RPGMENU";     // marca que ativa o painel PNG (resource pack)
const INVERTER_VERTICAL = false; // se W/S estiverem trocados, mude para true
const ATRIBUTOS = [
  { id: "forca", nome: "Força", cor: "§c" },
  { id: "agilidade", nome: "Agilidade", cor: "§a" },
  { id: "defesa", nome: "Defesa", cor: "§9" },
  { id: "tecnica", nome: "Técnica", cor: "§e" },
  { id: "magia", nome: "Magia", cor: "§d" },
];
const nomePoder = (attr, c, k) => `Poder ${c}${k}`; // provisório

// ===== Dados (salvos no jogador) =====
function carregar(p) {
  let d = {};
  try { d = JSON.parse(p.getDynamicProperty(PROP) ?? "{}"); } catch { d = {}; }
  d.livres = d.livres ?? 0;
  d.attr = d.attr ?? {};
  for (const a of ATRIBUTOS) {
    const x = d.attr[a.id] ?? {};
    x.pts = x.pts ?? 0;
    x.esc = Array.isArray(x.esc) && x.esc.length === ETAPAS ? x.esc : Array(ETAPAS).fill(null);
    d.attr[a.id] = x;
  }
  return d;
}
const salvar = (p, d) => p.setDynamicProperty(PROP, JSON.stringify(d));
const liberada = (x, k) => x.pts >= PTS_ETAPA * k; // k de 1 a 5
const bonusLiberado = (x) => x.pts >= MAX_PTS && x.esc.every((e) => e);
// 0 bloqueado, 1 disponível, 2 escolhido, 3 descartado
const estadoNo = (x, k, c) => (x.esc[k] ? (x.esc[k] === (c ? "B" : "A") ? "2" : "3") : liberada(x, k + 1) ? "1" : "0");
const maxComprar = (p) => Math.floor(p.level / NIVEIS_POR_PONTO);
const valido = (p) => { try { return typeof p.isValid === "function" ? p.isValid() : p.isValid !== false; } catch { return false; } };
const barra = (pts, seg = 10) => { const n = Math.floor((pts / MAX_PTS) * seg); return `§a${"█".repeat(n)}§8${"█".repeat(seg - n)}§r`; };

// ===== Ações de progressão =====
const processando = new Set();
const R = (k, t) => ({ k, t }); // k: chave da mensagem do painel | t: texto detalhado

function investir(p, i, q) {
  const d = carregar(p);
  const x = d.attr[ATRIBUTOS[i].id];
  const n = Math.min(q, d.livres, MAX_PTS - x.pts);
  if (n < 1) return d.livres < 1 ? R("err_livres", "§eSem pontos livres.") : R("err_max", "§eAtributo no máximo.");
  d.livres -= n;
  x.pts += n;
  salvar(p, d);
  return R("ok_inv", `§a+${n} em ${ATRIBUTOS[i].nome} (${x.pts}/${MAX_PTS})`);
}

function executarConversao(p, q) {
  if (processando.has(p.id)) return R("ocupado", "§eAguarde, operação em andamento.");
  processando.add(p.id);
  try {
    if (!valido(p)) return R("err_falha", "§cJogador inválido.");
    q = Math.floor(q);
    if (!(q >= 1)) return R("err_xp", `§cXP insuficiente: faltam ${Math.max(0, NIVEIS_POR_PONTO - p.level)} níveis (custo ${NIVEIS_POR_PONTO} por ponto).`);
    const custo = q * NIVEIS_POR_PONTO;
    if (p.level < custo) return R("err_xp", `§cXP insuficiente: faltam ${custo - p.level} níveis (custo ${custo}).`);
    const antes = p.level;
    let novo;
    try { novo = p.addLevels(-custo); } catch { return R("err_falha", "§cFalha ao cobrar XP. Nada foi alterado."); }
    if (novo !== antes - custo && p.level !== antes - custo) {
      try { p.addLevels(antes - p.level); } catch {}
      return R("err_falha", "§cFalha ao cobrar XP. Operação cancelada.");
    }
    let livres;
    try { const d = carregar(p); d.livres += q; salvar(p, d); livres = d.livres; }
    catch { try { p.addLevels(custo); } catch {} return R("err_falha", "§cFalha ao salvar. XP devolvido."); }
    try { p.playSound("random.levelup"); } catch {}
    return R("ok_conv", `§aConvertido: +${q} ponto(s) por ${custo} níveis. Livres: ${livres}`);
  } finally { processando.delete(p.id); }
}

function escolherPoder(p, i, k, c) {
  const a = ATRIBUTOS[i];
  const d = carregar(p);
  const x = d.attr[a.id];
  if (estadoNo(x, k, c) !== "1") return R("err_falha", "§cPoder indisponível.");
  const letra = c ? "B" : "A";
  x.esc[k] = letra;
  salvar(p, d);
  try { p.playSound("random.levelup"); } catch {}
  return R("ok_poder", `§aPoder escolhido: ${nomePoder(a.id, letra, k + 1)} (${a.nome})`);
}

// ===== Mapa do painel: ids dos pontos de seleção (devem bater com o resource pack) =====
// 0-4 banners | 5-9 "+10" | 10-59 nós (10 + atr*10 + etapa*2 + caminho) | 60-64 bônus | 65 converter | 66 converter tudo | 67 fechar
function decodificar(id) {
  if (id < 5) return { t: "banner", i: id };
  if (id < 10) return { t: "plus", i: id - 5 };
  if (id < 60) { const n = id - 10; return { t: "no", i: Math.floor(n / 10), k: Math.floor((n % 10) / 2), c: n % 2 }; }
  if (id < 65) return { t: "bonus", i: id - 60 };
  return { t: id === 65 ? "conv1" : id === 66 ? "convAll" : "fechar" };
}
const idNo = (i, k, c) => 10 + i * 10 + k * 2 + c;

function vizinho(id, dir) {
  const d = decodificar(id);
  const dest = ["c1", "c1", "ca", "ca", "fe"];
  let r = id;
  if (d.t === "banner") {
    if (dir === "baixo") r = 5 + d.i;
    else if (dir === "esq" && d.i > 0) r = d.i - 1;
    else if (dir === "dir") r = d.i < 4 ? d.i + 1 : 65;
  } else if (d.t === "plus") {
    if (dir === "cima") r = d.i;
    else if (dir === "baixo") r = idNo(d.i, 0, 0);
    else if (dir === "esq" && d.i > 0) r = 5 + d.i - 1;
    else if (dir === "dir") r = d.i < 4 ? 5 + d.i + 1 : 65;
  } else if (d.t === "no") {
    const { i, k, c } = d;
    if (dir === "cima") r = k > 0 ? idNo(i, k - 1, c) : 5 + i;
    else if (dir === "baixo") r = k < 4 ? idNo(i, k + 1, c) : 60 + i;
    else if (dir === "esq") r = c === 1 ? idNo(i, k, 0) : i > 0 ? idNo(i - 1, k, 1) : id;
    else if (dir === "dir") r = c === 0 ? idNo(i, k, 1) : i < 4 ? idNo(i + 1, k, 0) : ({ c1: 65, ca: 66, fe: 67 })[dest[k]];
  } else if (d.t === "bonus") {
    if (dir === "cima") r = idNo(d.i, 4, 0);
    else if (dir === "esq" && d.i > 0) r = 60 + d.i - 1;
    else if (dir === "dir") r = d.i < 4 ? 60 + d.i + 1 : 67;
  } else if (d.t === "conv1") {
    if (dir === "baixo") r = 66; else if (dir === "esq") r = idNo(4, 0, 1);
  } else if (d.t === "convAll") {
    if (dir === "cima") r = 65; else if (dir === "baixo") r = 67; else if (dir === "esq") r = idNo(4, 2, 1);
  } else if (d.t === "fechar") {
    if (dir === "cima") r = 66; else if (dir === "esq") r = idNo(4, 4, 1);
  }
  return r;
}

// ===== Texto de cada ponto (dica na barra de ação; também usado no modo texto) =====
function descrever(p, id) {
  const d = carregar(p), N = NIVEIS_POR_PONTO, t = decodificar(id);
  if (t.t === "banner" || t.t === "plus") {
    const a = ATRIBUTOS[t.i], x = d.attr[a.id];
    return { titulo: `${a.cor}§l${a.nome}`, sub: `${barra(x.pts)} §f${x.pts}/${MAX_PTS}  §7Livres: §e${d.livres}`,
      dica: `${a.cor}${a.nome} §f${x.pts}/${MAX_PTS} §7- Espaço: investir ${t.t === "banner" ? 1 : 10} ponto(s)` };
  }
  if (t.t === "no") {
    const a = ATRIBUTOS[t.i], x = d.attr[a.id], st = estadoNo(x, t.k, t.c), nome = nomePoder(a.id, "AB"[t.c], t.k + 1);
    const txt = { "0": `§8Bloqueado (${PTS_ETAPA * (t.k + 1)} pts)`, "1": "§eDisponível - Espaço duas vezes escolhe", "2": "§aEscolhido", "3": "§4Descartado" }[st];
    return { titulo: `${a.cor}${nome}`, sub: txt, dica: `${a.cor}${a.nome} §7Etapa ${t.k + 1}: ${nome} - ${txt}` };
  }
  if (t.t === "bonus") {
    const a = ATRIBUTOS[t.i], x = d.attr[a.id], ok = bonusLiberado(x);
    return { titulo: `${a.cor}Bônus especial`, sub: ok ? "§6Desbloqueado" : `§8Bloqueado: ${MAX_PTS} pts e ${ETAPAS} etapas`, dica: `${a.cor}Bônus ${a.nome}: ${ok ? "§6desbloqueado" : "§8bloqueado"}` };
  }
  if (t.t === "conv1") return { titulo: "§6§lConverter 1 ponto", sub: `§7Custo §a${N} níveis §7| XP: §a${p.level}`, dica: `§6Converter: ${N} níveis = 1 ponto §7(Espaço duas vezes)` };
  if (t.t === "convAll") { const m = maxComprar(p); return { titulo: "§6§lConverter tudo", sub: `§7+§e${m}§7 ponto(s) por §a${m * N}§7 níveis`, dica: `§6Converter tudo: +${m} ponto(s) por ${m * N} níveis §7(Espaço duas vezes)` }; }
  return { titulo: "§4§lFechar", sub: "§7Fecha o menu", dica: "§4Fechar o menu" };
}

// ===== Painel: códigos enviados no título (o resource pack desenha o PNG) =====
function digitos(F, v, centrado) {
  const str = String(Math.max(0, Math.min(999, Math.floor(v)))), c = str.length;
  let r = "";
  for (let i = 0; i < c; i++) r += centrado ? `;${F}${c}${i}${str[i]}` : `;${F}${i}${str[i]}`;
  return r;
}
function chaveCursor(p, id) {
  const t = decodificar(id), d = carregar(p);
  if (t.t === "banner") return `banner${t.i}`;
  if (t.t === "plus") return `plus${t.i}`;
  if (t.t === "no") return `no${t.i}_${estadoNo(d.attr[ATRIBUTOS[t.i].id], t.k, t.c)}`;
  if (t.t === "bonus") return `bonus${t.i}_${bonusLiberado(d.attr[ATRIBUTOS[t.i].id]) ? 1 : 0}`;
  return t.t; // conv1, convAll, fechar
}
const flashAtivo = (s) => (s.flash && system.currentTick < s.flash.ate ? s.flash : null);
// O painel é atualizado por títulos curtos, um por grupo (cada grupo guarda o seu último valor no resource pack).
// 1 cursor+mensagem | 2 banners A-C | 3 banners D-E + poder | 4 livres+XP | 5..9 estados dos poderes de cada atributo
const GRUPOS = 9;
function textoGrupo(p, s, g, d) {
  let t = "";
  const pts = (i) => d.attr[ATRIBUTOS[i].id].pts;
  if (g === 1) {
    const fl = flashAtivo(s);
    t = `;${s.arm ? "k" : "c"}${s.cursor};m${KEYS_MSG.indexOf(fl ? fl.k : chaveCursor(p, s.cursor))}`;
  } else if (g === 2) t = digitos("A", pts(0), true) + digitos("B", pts(1), true) + digitos("C", pts(2), true);
  else if (g === 3) t = digitos("D", pts(3), true) + digitos("E", pts(4), true) + digitos("P", ATRIBUTOS.reduce((a, _, i) => a + pts(i), 0), true);
  else if (g === 4) t = digitos("L", d.livres, false) + digitos("X", p.level, false);
  else {
    const x = d.attr[ATRIBUTOS[g - 5].id];
    for (let k = 0; k < ETAPAS; k++) {
      const v = x.esc[k] ? (x.esc[k] === "A" ? 2 : 3) : liberada(x, k + 1) ? 1 : 0;
      if (v) t += `;s${k}${v}`;
    }
    if (bonusLiberado(x)) t += ";z";
  }
  return `${TOKEN}@${g}@${t};`;
}
function enviarPainel(p, s) {
  const d = carregar(p), agora = system.currentTick;
  s.enviado = s.enviado ?? {};
  let alvo = null, txt = "";
  for (let g = 1; g <= GRUPOS; g++) { const t = textoGrupo(p, s, g, d); if (s.enviado[g] !== t) { alvo = g; txt = t; break; } }
  if (alvo === null) { // nada mudou: reenvia um grupo de tempos em tempos para o título (e o painel) não sumirem
    if (agora - s.ultimo < 12) return;
    s.rr = ((s.rr ?? 0) % GRUPOS) + 1; alvo = s.rr; txt = textoGrupo(p, s, alvo, d);
  }
  s.enviado[alvo] = txt;
  s.ultimo = agora;
  try { p.onScreenDisplay.setTitle(txt, { fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 0 }); } catch {}
}

// ===== Entrada por teclado (WASD / Espaço / Shift) =====
const sessoes = new Map();
const CATS = ["Movement", "Jump", "Sneak", "Mount", "Dismount"];
const modo = () => (world.getDynamicProperty("rpg:modo") === "texto" ? "texto" : "painel");

function bloquear(p, travar) {
  for (const n of CATS) {
    const cat = InputPermissionCategory?.[n];
    if (cat === undefined) continue;
    try { p.inputPermissions.setPermissionCategory(cat, !travar); } catch {}
  }
}
function hud(p, esconder) {
  try {
    if (!esconder) return p.onScreenDisplay.setHudVisibility(HudVisibility.Reset);
    const el = ["Hotbar", "Health", "Hunger", "Armor", "Crosshair", "ItemText", "AirBubbles", "ProgressBar", "PaperDoll", "StatusEffects"]
      .map((n) => HudElement?.[n]).filter((x) => x !== undefined);
    p.onScreenDisplay.setHudVisibility(HudVisibility.Hide, el);
  } catch {}
}
const aviso = (s, r) => { s.flash = { k: r.k, t: r.t, ate: system.currentTick + 60 }; s.sujo = true; };

function leitura(p) {
  let mv = { x: 0, y: 0 }, pulo = false, agacha = false;
  try {
    mv = p.inputInfo.getMovementVector();
    pulo = p.inputInfo.getButtonState(InputButton.Jump) === ButtonState.Pressed;
    agacha = p.inputInfo.getButtonState(InputButton.Sneak) === ButtonState.Pressed;
  } catch { pulo = !!p.isJumping; agacha = !!p.isSneaking; }
  const vy = INVERTER_VERTICAL ? -mv.y : mv.y;
  return { cima: vy > 0.5, baixo: vy < -0.5, esq: mv.x > 0.5, dir: mv.x < -0.5, pulo, agacha };
}

function abrir(p) {
  const s = { cursor: 0, arm: null, flash: null, sujo: true, ultimo: -100, hold: {}, cool: 0, enviado: {}, rr: 0 };
  sessoes.set(p.id, s);
  bloquear(p, true);
  hud(p, true);
  const e = leitura(p);
  for (const k of Object.keys(e)) s.hold[k] = e[k] ? -1000 : 0;
}
function limparHud(p) {
  // o painel só some quando o título deixa de conter a marca: envia um título neutro e limpa depois
  try { p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 }); } catch {}
  try { p.onScreenDisplay.setActionBar(""); } catch {}
  system.runTimeout(() => {
    if (sessoes.has(p.id) || !valido(p)) return;
    try { p.runCommand("title @s clear"); p.runCommand("title @s reset"); } catch {}
  }, 4);
}
function fechar(p) {
  sessoes.delete(p.id);
  bloquear(p, false);
  hud(p, false);
  limparHud(p);
}

function ativar(p, s) {
  const id = s.cursor, t = decodificar(id), N = NIVEIS_POR_PONTO;
  const armar = (chave, descr, acao) => {
    if (s.arm && s.arm.id === id) { s.arm = null; aviso(s, acao()); }
    else { s.arm = { id }; aviso(s, R(chave, `§eEspaço de novo para confirmar: ${descr} §7(Shift cancela)`)); }
  };
  if (t.t === "banner") aviso(s, investir(p, t.i, 1));
  else if (t.t === "plus") aviso(s, investir(p, t.i, 10));
  else if (t.t === "no") {
    const a = ATRIBUTOS[t.i], x = carregar(p).attr[a.id], st = estadoNo(x, t.k, t.c);
    if (st === "1") armar("arm_poder", `${nomePoder(a.id, "AB"[t.c], t.k + 1)} (definitivo)`, () => escolherPoder(p, t.i, t.k, t.c));
    else if (st === "0") aviso(s, R("err_bloq", `§eBloqueado: ${PTS_ETAPA * (t.k + 1)} pontos.`));
    else aviso(s, st === "2" ? R("info_esc", "§eJá escolhido.") : R("info_desc", "§7Descartado."));
  } else if (t.t === "bonus") {
    aviso(s, R(chaveCursor(p, id), ""));
  } else if (t.t === "conv1" || t.t === "convAll") {
    const m = maxComprar(p), q = t.t === "conv1" ? 1 : m;
    if (m < 1) aviso(s, executarConversao(p, 0));
    else armar("arm_conv", `+${q} ponto(s) por ${q * N} níveis`, () => executarConversao(p, q));
  } else fechar(p);
}

function desenhar(p, s) { // modo texto (plano B)
  try {
    const o = descrever(p, s.cursor), fl = flashAtivo(s);
    p.onScreenDisplay.setTitle(`§8« §r${o.titulo} §8»`, { subtitle: o.sub, fadeInDuration: 0, stayDuration: 30, fadeOutDuration: 0 });
    p.onScreenDisplay.setActionBar(fl && fl.t ? fl.t : `${o.dica} §8| §7W/A/S/D mover  Espaço  Shift`);
  } catch {}
}

function tick(p, s) {
  if (!valido(p)) return sessoes.delete(p.id);
  const e = leitura(p), ev = {};
  for (const k of Object.keys(e)) {
    s.hold[k] = e[k] ? (s.hold[k] ?? 0) + 1 : 0;
    ev[k] = s.hold[k] === 1 || (["cima", "baixo", "esq", "dir"].includes(k) && s.hold[k] > 12 && (s.hold[k] - 12) % 3 === 0);
  }
  if (s.cool > 0) s.cool--;
  else {
    const dir = ev.cima ? "cima" : ev.baixo ? "baixo" : ev.esq ? "esq" : ev.dir ? "dir" : null;
    if (dir) {
      const novo = vizinho(s.cursor, dir);
      if (novo !== s.cursor) { s.cursor = novo; s.arm = null; s.sujo = true; }
    } else if (s.hold.pulo === 1) { s.cool = 4; ativar(p, s); s.sujo = true; }
    else if (s.hold.agacha === 1) {
      s.cool = 4;
      if (s.arm) { s.arm = null; aviso(s, R("cancelado", "§7Cancelado.")); } else fechar(p);
    }
  }
  if (!sessoes.has(p.id)) return;
  if (modo() === "painel") { s.sujo = false; enviarPainel(p, s); }
  else if (s.sujo || system.currentTick - s.ultimo >= 10) { s.sujo = false; s.ultimo = system.currentTick; desenhar(p, s); }
}

system.runInterval(() => {
  const vivos = new Set();
  for (const p of world.getAllPlayers()) {
    vivos.add(p.id);
    const s = sessoes.get(p.id);
    if (!s) continue;
    try {
      const vida = p.getComponent("minecraft:health");
      if (vida && vida.currentValue <= 0) { fechar(p); continue; }
      tick(p, s);
    } catch (err) {
      fechar(p);
      p.sendMessage(`§c[RPG] Erro: ${err}`);
    }
  }
  for (const id of [...sessoes.keys()]) if (!vivos.has(id)) sessoes.delete(id);
}, 1);

// ===== Eventos =====
world.afterEvents.itemUse.subscribe((ev) => {
  if (ev.itemStack?.typeId !== ITEM_ID) return;
  const p = ev.source;
  if (sessoes.has(p.id)) fechar(p); else abrir(p);
});
world.afterEvents.playerSpawn.subscribe((ev) => { if (!sessoes.has(ev.player.id)) { bloquear(ev.player, false); hud(ev.player, false); } });

// /scriptevent rpg:menu | rpg:fechar | rpg:teclas | rpg:modo texto|painel
const depurar = new Map();
system.afterEvents.scriptEventReceive.subscribe((ev) => {
  if (ev.id === "rpg:modo") {
    const m = (ev.message ?? "").trim() === "texto" ? "texto" : "painel";
    world.setDynamicProperty("rpg:modo", m);
    world.sendMessage(`§7[RPG] Modo do menu: ${m}`);
    return;
  }
  const p = ev.sourceEntity;
  if (!p || p.typeId !== "minecraft:player") return;
  if (ev.id === "rpg:menu") { if (!sessoes.has(p.id)) abrir(p); }
  else if (ev.id === "rpg:fechar") fechar(p);
  else if (ev.id === "rpg:teclas") depurar.set(p.id, system.currentTick + 300);
});
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const ate = depurar.get(p.id);
    if (!ate) continue;
    if (system.currentTick > ate) { depurar.delete(p.id); continue; }
    try {
      const mv = p.inputInfo.getMovementVector();
      p.onScreenDisplay.setActionBar(`x=${mv.x.toFixed(1)} y=${mv.y.toFixed(1)} pulo=${p.inputInfo.getButtonState(InputButton.Jump)} agachar=${p.inputInfo.getButtonState(InputButton.Sneak)}`);
    } catch {}
  }
}, 2);
