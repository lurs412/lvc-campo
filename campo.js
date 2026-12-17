/* LVC Campo — anotações de afundamento no celular (funciona sem internet depois de instalado).
   Guarda tudo no próprio celular (IndexedDB) até "Enviar para a Central" gerar o arquivo campo_….json. */
"use strict";
const VERSAO = "1.0.0";
const FORMATO = "central-lvc-campo";
const LIMITES = { trilha: [6, 13, 25], local: [13, 25, 50] };        // mm: baixa, média, alta (ASTM D6433)
const NOME_TIPO = { ATP: "Trilha de roda plástico", ATC: "Trilha de roda consolidação",
                    ALP: "Local plástico", ALC: "Local consolidação" };
const TRILHA = { ATP: true, ATC: true, ALP: false, ALC: false };
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ---------------------------------------------------------------- armazenamento (IndexedDB)
let banco;
function abrirBanco() {
  return new Promise((ok, erro) => {
    const r = indexedDB.open("lvc-campo", 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore("sessoes", { keyPath: "id" });
      db.createObjectStore("anotacoes", { keyPath: "id" }).createIndex("sessao", "sessao");
      db.createObjectStore("fotos");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}
function tx(loja, modo, fn) {
  return new Promise((ok, erro) => {
    const t = banco.transaction(loja, modo);
    let res;
    t.oncomplete = () => ok(res);
    t.onerror = () => erro(t.error);
    t.onabort = () => erro(t.error || new Error("gravação cancelada"));
    res = fn(t.objectStore(loja));
  });
}
const pedido = (r) => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
const todos = (loja) => new Promise((ok, erro) => {
  const r = banco.transaction(loja).objectStore(loja).getAll();
  r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error);
});
const pegar = (loja, chave) => pedido(banco.transaction(loja).objectStore(loja).get(chave));
const gravar = (loja, obj, chave) => tx(loja, "readwrite", (s) => (chave === undefined ? s.put(obj) : s.put(obj, chave)));
const apagar = (loja, chave) => tx(loja, "readwrite", (s) => s.delete(chave));

function novoId() {
  const r = new Uint8Array(6);
  crypto.getRandomValues(r);
  return Date.now().toString(36) + "-" + [...r].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const agoraISO = () => new Date().toISOString();
const hora = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dia = (iso) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
function num(txt) {
  const v = parseFloat(String(txt || "").replace(",", ".").trim());
  return Number.isFinite(v) && v >= 0 ? v : null;
}
function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("oculto");
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.add("oculto"), ms);
}

// ---------------------------------------------------------------- GPS
const gps = { fix: null, erro: "" };
function classeGps(p) { return p == null ? "ruim" : p <= 10 ? "bom" : p <= 25 ? "medio" : "ruim"; }
function ligarGps() {
  if (!("geolocation" in navigator)) { gps.erro = "sem GPS"; mostrarGps(); return; }
  navigator.geolocation.watchPosition((pos) => {
    gps.fix = { lat: pos.coords.latitude, lon: pos.coords.longitude, precisao_m: Math.round(pos.coords.accuracy),
                quando: new Date(pos.timestamp).toISOString() };
    gps.erro = "";
    mostrarGps();
    if (anot.aberta) melhorarPosicao();
  }, (e) => {
    gps.erro = e.code === 1 ? "GPS negado" : "sem sinal";
    mostrarGps();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function mostrarGps() {
  const el = $("#gps");
  const p = gps.fix && Date.now() - new Date(gps.fix.quando) < 30000 ? gps.fix.precisao_m : null;
  el.className = "gps " + classeGps(p);
  el.textContent = p != null ? `GPS ±${p} m` : gps.erro || "GPS …";
}

// ---------------------------------------------------------------- telas
function mostrar(tela) {
  $$(".tela").forEach((t) => t.classList.toggle("oculto", t.id !== "tela-" + tela));
  window.scrollTo(0, 0);
}
let sessao = null;          // sessão aberta

async function atualizarInicio() {
  const [ss, aa] = await Promise.all([todos("sessoes"), todos("anotacoes")]);
  const pend = aa.filter((a) => !a.enviado);
  const el = $("#resumo");
  if (!aa.length) {
    el.textContent = "Nenhuma anotação.";
  } else {
    const porSessao = ss.sort((a, b) => b.inicio.localeCompare(a.inicio)).map((s) => {
      const n = aa.filter((a) => a.sessao === s.id);
      if (!n.length) return "";
      const p = n.filter((a) => !a.enviado).length;
      return `<div>${dia(s.inicio)} ${hora(s.inicio)} · <b>${esc(s.rodovia || "?")}</b> ${esc(s.de || "")} → ${esc(s.para || "")}: ` +
             `<b>${n.length}</b> anotação(ões)${p ? `, <b>${p} por enviar</b>` : ", enviadas"}</div>`;
    }).join("");
    el.innerHTML = porSessao;
  }
  $("#btn-enviar").disabled = !pend.length;
  $("#btn-enviar").textContent = pend.length ? `Enviar para a Central (${pend.length})` : "Nada por enviar";
  $("#btn-limpar").disabled = !aa.some((a) => a.enviado);
  $("#btn-reenviar").disabled = !aa.length;
  const av = $("#aviso-pend");
  av.classList.toggle("oculto", !pend.length);
  av.innerHTML = `<b>${pend.length} anotação(ões) ainda não enviada(s)</b> para a Central. Envie no fim do dia: o iPhone pode ` +
                 `apagar dados de sites guardados por muito tempo.`;
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

async function iniciarSessao() {
  const s = { id: novoId(), rodovia: $("#s-rodovia").value.trim().toUpperCase(), de: $("#s-de").value.trim(),
              para: $("#s-para").value.trim(), operador: $("#s-operador").value.trim(), zerar_flechas: $("#s-zerar").checked,
              inicio: agoraISO(), fim: null };
  if (!s.rodovia || !s.de || !s.para) { toast("Preencha a rodovia e o sentido (saindo de / indo para)"); return; }
  s.sentido = `${s.de} → ${s.para}`;
  localStorage.setItem("lvc-campo-ultimos", JSON.stringify({ rodovia: s.rodovia, de: s.de, para: s.para, operador: s.operador }));
  await gravar("sessoes", s);
  localStorage.setItem("lvc-campo-sessao", s.id);
  abrirSessao(s);
}
async function abrirSessao(s) {
  sessao = s;
  $("#ss-tit").textContent = `${s.rodovia} · ${s.de} → ${s.para}`;
  $("#ss-sub").textContent = `desde ${hora(s.inicio)}${s.operador ? " · " + s.operador : ""}${s.zerar_flechas ? " · todos os afundamentos" : ""}`;
  await desenharLista();
  mostrar("sessao");
}
async function desenharLista() {
  const aa = (await pedido(banco.transaction("anotacoes").objectStore("anotacoes").index("sessao").getAll(sessao.id)))
    .sort((a, b) => b.quando.localeCompare(a.quando));
  $("#ss-n").textContent = aa.length;
  const el = $("#lista");
  if (!aa.length) { el.innerHTML = `<div class="vazio">Pare no afundamento, meça com a treliça e toque em “Anotar”.</div>`; return; }
  el.innerHTML = "";
  for (const a of aa) {
    const d = document.createElement("div");
    d.className = "item";
    const foto = a.tem_foto ? await pegar("fotos", a.id) : null;
    d.innerHTML = `${foto ? `<img alt="">` : ""}<div class="txt"><div class="t1">${hora(a.quando)} · ${a.tipo} ${esc(medida(a))}</div>` +
      `<div class="t2">${NOME_TIPO[a.tipo]} · ${a.faixa === "oposta" ? "faixa oposta" : "faixa do carro"}` +
      `${a.precisao_m != null ? ` · GPS ±${a.precisao_m} m` : " · sem GPS"}${a.enviado ? " · enviada" : ""}</div></div>` +
      `<button data-apagar="${a.id}">Apagar</button>`;
    if (foto) d.querySelector("img").src = URL.createObjectURL(foto);
    el.appendChild(d);
  }
}
function medida(a) {
  const p = [];
  if (TRILHA[a.tipo]) {
    if (a.flecha_tre_mm != null) p.push(`TRE ${fmt(a.flecha_tre_mm)} mm`);
    if (a.flecha_tri_mm != null) p.push(`TRI ${fmt(a.flecha_tri_mm)} mm`);
  } else if (a.profundidade_mm != null) p.push(`${fmt(a.profundidade_mm)} mm`);
  if (a.comprimento_m != null) p.push(`${fmt(a.comprimento_m)} m`);
  return p.join(", ");
}
const fmt = (v) => String(v).replace(".", ",");

async function encerrarSessao() {
  if (!confirm("Encerrar a sessão? As anotações ficam guardadas para enviar.")) return;
  sessao.fim = agoraISO();
  await gravar("sessoes", sessao);
  localStorage.removeItem("lvc-campo-sessao");
  sessao = null;
  await atualizarInicio();
  mostrar("inicio");
}

// ---------------------------------------------------------------- anotação
const anot = { aberta: false, tipo: null, trilha: "ambas", faixa: "sentido", foto: null, pos: null, quando: null, t0: 0 };
function abrirAnotacao() {
  Object.assign(anot, { aberta: true, tipo: null, trilha: "ambas", faixa: "sentido", foto: null, pos: null,
                        quando: agoraISO(), t0: Date.now() });
  ["#a-tre", "#a-tri", "#a-prof", "#a-larg", "#a-comp", "#a-obs"].forEach((s) => ($(s).value = ""));
  $("#a-foto").value = "";
  $("#a-foto-prev").classList.add("oculto");
  $$("#a-tipos button").forEach((b) => b.classList.remove("ativo"));
  marcarSeg("#a-trilhas", "ambas");
  marcarSeg("#a-faixa", "sentido");
  $("#a-trilha").classList.add("oculto");
  $("#a-local").classList.add("oculto");
  melhorarPosicao(true);
  atualizarSev();
  mostrar("anotar");
}
function melhorarPosicao(forcar) {
  // a posição é a do lugar onde o operador está: fica a melhor dos primeiros 60 s com o formulário aberto
  const f = gps.fix;
  if (f && Date.now() - new Date(f.quando) < 30000 &&
      (forcar || !anot.pos || (Date.now() - anot.t0 < 60000 && f.precisao_m < anot.pos.precisao_m))) {
    anot.pos = { ...f };
  }
  const el = $("#a-pos");
  if (!anot.pos) { el.innerHTML = `Posição: <b class="ruim">aguardando GPS…</b> (sem GPS a Central usa a posição do carro na hora)`; return; }
  el.innerHTML = `Posição: <b class="${classeGps(anot.pos.precisao_m)}">±${anot.pos.precisao_m} m</b> · hora ${hora(anot.quando)}`;
}
function marcarSeg(sel, v) { $$(sel + " button").forEach((b) => b.classList.toggle("ativo", b.dataset.v === v)); }
function escolherTipo(t) {
  anot.tipo = t;
  $$("#a-tipos button").forEach((b) => b.classList.toggle("ativo", b.dataset.tipo === t));
  $("#a-trilha").classList.toggle("oculto", !TRILHA[t]);
  $("#a-local").classList.toggle("oculto", TRILHA[t]);
  mostrarTrilhas();
  atualizarSev();
}
function mostrarTrilhas() {
  $("#l-tre").classList.toggle("oculto", anot.trilha === "TRI");
  $("#l-tri").classList.toggle("oculto", anot.trilha === "TRE");
}
function profundidadeAnot() {
  if (!anot.tipo) return null;
  if (!TRILHA[anot.tipo]) return num($("#a-prof").value);
  const v = [anot.trilha !== "TRI" ? num($("#a-tre").value) : null, anot.trilha !== "TRE" ? num($("#a-tri").value) : null]
    .filter((x) => x != null);
  return v.length ? Math.max(...v) : null;
}
function atualizarSev() {
  const el = $("#a-sev");
  const mm = profundidadeAnot();
  if (!anot.tipo || mm == null) { el.textContent = ""; return; }
  const [b, m, a] = LIMITES[TRILHA[anot.tipo] ? "trilha" : "local"];
  el.innerHTML = mm < b ? `Abaixo de ${b} mm: entra no LVC/IGG, <b>não entra no PCI</b>`
    : `Severidade no PCI: <b>${mm < m ? "Baixa" : mm < a ? "Média" : "Alta"}</b> (${mm < m ? `${b}–${m}` : mm < a ? `${m}–${a}` : `> ${a}`} mm)`;
}
async function escolherFoto(ev) {
  const arq = ev.target.files && ev.target.files[0];
  if (!arq) return;
  try {
    anot.foto = await reduzir(arq, 1600, 0.82);
    const img = $("#a-foto-prev");
    img.src = URL.createObjectURL(anot.foto);
    img.classList.remove("oculto");
  } catch (e) {
    toast("Não deu para ler a foto: " + e.message);
  }
}
function reduzir(arq, lado, qualidade) {
  return new Promise((ok, erro) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      c.toBlob((b) => (b ? ok(b) : erro(new Error("falha ao comprimir"))), "image/jpeg", qualidade);
    };
    img.onerror = () => erro(new Error("imagem inválida"));
    img.src = URL.createObjectURL(arq);
  });
}
async function salvarAnotacao() {
  if (!anot.tipo) { toast("Escolha o tipo do afundamento"); return; }
  const tre = anot.trilha !== "TRI" ? num($("#a-tre").value) : null;
  const tri = anot.trilha !== "TRE" ? num($("#a-tri").value) : null;
  const prof = num($("#a-prof").value);
  const semMedida = TRILHA[anot.tipo] ? tre == null && tri == null : prof == null;
  if (semMedida && !confirm("Salvar sem a flecha/profundidade? Sem ela o defeito entra no LVC, mas não na severidade do PCI nem na flecha do IGG.")) return;
  const a = { id: novoId(), sessao: sessao.id, quando: anot.quando, tipo: anot.tipo,
              trilha: TRILHA[anot.tipo] ? anot.trilha : null,
              flecha_tre_mm: TRILHA[anot.tipo] ? tre : null, flecha_tri_mm: TRILHA[anot.tipo] ? tri : null,
              profundidade_mm: TRILHA[anot.tipo] ? null : prof, largura_m: TRILHA[anot.tipo] ? null : num($("#a-larg").value),
              comprimento_m: num($("#a-comp").value), faixa: anot.faixa, obs: $("#a-obs").value.trim(),
              lat: anot.pos ? anot.pos.lat : null, lon: anot.pos ? anot.pos.lon : null,
              precisao_m: anot.pos ? anot.pos.precisao_m : null, gps_quando: anot.pos ? anot.pos.quando : null,
              tem_foto: !!anot.foto, enviado: null };
  if (anot.foto) await gravar("fotos", anot.foto, a.id);
  await gravar("anotacoes", a);
  anot.aberta = false;
  toast(`Anotado: ${a.tipo} ${medida(a)}`);
  await desenharLista();
  mostrar("sessao");
}
async function apagarAnotacao(id) {
  if (!confirm("Apagar esta anotação do celular?")) return;
  await apagar("anotacoes", id);
  await apagar("fotos", id);
  await desenharLista();
}

// ---------------------------------------------------------------- envio
const paraDataURL = (blob) => new Promise((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => erro(r.error);
  r.readAsDataURL(blob);
});
async function montarPacote(soPendentes) {
  const [ss, aa] = await Promise.all([todos("sessoes"), todos("anotacoes")]);
  const lista = aa.filter((a) => !soPendentes || !a.enviado).sort((a, b) => a.quando.localeCompare(b.quando));
  const ids = new Set(lista.map((a) => a.sessao));
  const anotacoes = [];
  for (const a of lista) {
    const { tem_foto, enviado, ...resto } = a;
    const foto = tem_foto ? await pegar("fotos", a.id) : null;
    anotacoes.push({ ...resto, foto: foto ? await paraDataURL(foto) : null });
  }
  return { lista, pacote: { formato: FORMATO, versao: 1, app: "LVC Campo " + VERSAO, gerado: agoraISO(),
                            fuso_min: -new Date().getTimezoneOffset(),
                            sessoes: ss.filter((s) => ids.has(s.id)), anotacoes } };
}
async function marcarEnviadas(lista) {
  const quando = agoraISO();
  for (const a of lista) await gravar("anotacoes", { ...a, enviado: quando });
}
function nomeArquivo() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `campo_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.json`;
}
async function enviar(soPendentes) {
  const { lista, pacote } = await montarPacote(soPendentes);
  if (!lista.length) { toast("Nada para enviar"); return; }
  const nome = nomeArquivo();
  const arquivo = new File([JSON.stringify(pacote)], nome, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
    try {
      await navigator.share({ files: [arquivo], title: nome });
    } catch (e) {
      if (e.name === "AbortError") { toast("Envio cancelado: nada foi marcado como enviado"); return; }
      toast("Não deu para compartilhar: " + e.message); return;
    }
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(arquivo);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (!confirm(`O arquivo ${nome} foi salvo? (OK marca as ${lista.length} anotações como enviadas)`)) return;
  }
  await marcarEnviadas(lista);
  toast(`${lista.length} anotação(ões) no arquivo ${nome}`);
  await atualizarInicio();
}
async function centralNaRede() {
  // aberto pela própria Central (rede do escritório): dá para mandar direto, sem arquivo
  try {
    const r = await fetch("../api/campo/estado", { cache: "no-store" });
    return r.ok && (await r.json()).central === true;
  } catch { return false; }
}
async function enviarDireto() {
  const { lista, pacote } = await montarPacote(true);
  if (!lista.length) { toast("Nada para enviar"); return; }
  const b = $("#btn-direto");
  b.disabled = true;
  b.textContent = "Enviando…";
  try {
    const r = await fetch("../api/campo/importar", { method: "POST", headers: { "Content-Type": "application/json" },
                                                     body: JSON.stringify(pacote) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || r.status);
    await marcarEnviadas(lista);
    toast(`Central recebeu ${d.recebidas}: ${d.casadas} casada(s) com o vídeo`, 4000);
  } catch (e) {
    toast("Falhou: " + e.message, 4000);
  } finally {
    b.disabled = false;
    b.textContent = "Enviar direto para a Central (rede do escritório)";
    await atualizarInicio();
  }
}
async function limparEnviadas() {
  const aa = (await todos("anotacoes")).filter((a) => a.enviado);
  if (!aa.length || !confirm(`Apagar do celular as ${aa.length} anotação(ões) já enviadas? Confira antes se a Central importou.`)) return;
  for (const a of aa) { await apagar("anotacoes", a.id); await apagar("fotos", a.id); }
  const restam = new Set((await todos("anotacoes")).map((a) => a.sessao));
  for (const s of await todos("sessoes")) if (!restam.has(s.id) && s.fim) await apagar("sessoes", s.id);
  await atualizarInicio();
}

// ---------------------------------------------------------------- início
async function iniciar() {
  $("#versao").textContent = "LVC Campo " + VERSAO;
  try {
    banco = await abrirBanco();
  } catch (e) {
    document.body.innerHTML = `<p style="padding:20px">Este navegador não deixa guardar dados (${esc(e.message)}). ` +
      `Abra no Safari fora da navegação privada.</p>`;
    return;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});
  const naTela = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  $("#aviso-instalar").classList.toggle("oculto", !!naTela || !/iPhone|iPad/.test(navigator.userAgent));
  const ult = JSON.parse(localStorage.getItem("lvc-campo-ultimos") || "{}");
  $("#s-rodovia").value = ult.rodovia || "";
  $("#s-de").value = ult.de || "";
  $("#s-para").value = ult.para || "";
  $("#s-operador").value = ult.operador || "";

  $("#btn-iniciar").onclick = iniciarSessao;
  $("#btn-anotar").onclick = abrirAnotacao;
  $("#btn-encerrar").onclick = encerrarSessao;
  $("#btn-cancelar").onclick = () => { anot.aberta = false; mostrar("sessao"); };
  $("#btn-salvar").onclick = salvarAnotacao;
  $("#btn-gps").onclick = () => { anot.pos = null; anot.t0 = Date.now(); melhorarPosicao(true); };
  $("#btn-enviar").onclick = () => enviar(true);
  $("#btn-reenviar").onclick = () => enviar(false);
  $("#btn-direto").onclick = enviarDireto;
  $("#btn-limpar").onclick = limparEnviadas;
  $("#a-foto").onchange = escolherFoto;
  $$("#a-tipos button").forEach((b) => (b.onclick = () => escolherTipo(b.dataset.tipo)));
  $$("#a-trilhas button").forEach((b) => (b.onclick = () => { anot.trilha = b.dataset.v; marcarSeg("#a-trilhas", anot.trilha); mostrarTrilhas(); atualizarSev(); }));
  $$("#a-faixa button").forEach((b) => (b.onclick = () => { anot.faixa = b.dataset.v; marcarSeg("#a-faixa", anot.faixa); }));
  ["#a-tre", "#a-tri", "#a-prof"].forEach((s) => $(s).addEventListener("input", atualizarSev));
  $("#lista").addEventListener("click", (e) => { const id = e.target.dataset && e.target.dataset.apagar; if (id) apagarAnotacao(id); });

  ligarGps();
  setInterval(mostrarGps, 5000);
  await atualizarInicio();
  if (await centralNaRede()) $("#btn-direto").classList.remove("oculto");
  const aberta = localStorage.getItem("lvc-campo-sessao");
  const s = aberta ? await pegar("sessoes", aberta) : null;
  if (s && !s.fim) abrirSessao(s);
  else mostrar("inicio");
}
iniciar();
