'use strict';
// El escáner abría la cámara frontal. Causa comprobada en html5-qrcode 2.3.8
// (línea `var a = c ? s.videoConstraints : h.createVideoConstraints(t)`): cuando
// el config trae videoConstraints, la librería usa ESAS constraints y descarta el
// primer argumento de start() (facingMode o deviceId). El lector pedía
// {facingMode:"environment"} en el primer argumento y width/height/focusMode en
// videoConstraints, así que getUserMedia nunca recibía facingMode y el navegador
// abría su cámara por defecto, la frontal en el celular de planta. El deviceId del
// desplegable viajaba por el mismo camino ignorado: cambiar de cámara no tenía
// efecto. La cámara pedida debe ir DENTRO de videoConstraints.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FUENTE = path.join(__dirname, '..', 'index.html');

const CAMARAS = [
  { id: 'id-frontal', label: 'camera2 1, facing front' },
  { id: 'id-trasera', label: 'camera2 0, facing back' },
];

function cargar(opciones) {
  const op = opciones || {};
  const mapa = {};
  function crear(id) {
    if (mapa[id]) return mapa[id];
    const el = {
      id: id, value: '', textContent: '', innerHTML: '', className: '', style: {}, disabled: false,
      children: [], src: '', options: [],
      classList: { toggle: function () { }, add: function () { }, remove: function () { } },
      setAttribute: function () { }, getAttribute: function () { return null; },
      querySelector: function () { return { checked: false }; },
      addEventListener: function () { },
      append: function (c) { this.children.push(c); },
      replaceChildren: function () { this.children = Array.prototype.slice.call(arguments); },
      focus: function () { },
    };
    mapa[id] = el;
    return el;
  }
  const llamadas = [];
  const fetch = function (url, opts) {
    llamadas.push({ url: url, opts: opts || null });
    return Promise.resolve({ json: function () { return Promise.resolve([]); } });
  };
  const almacen = {
    datos: {},
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(this.datos, k) ? this.datos[k] : null; },
    setItem: function (k, v) { this.datos[k] = String(v); },
  };
  if (op.guardada) almacen.datos.camaraDespachos = op.guardada;

  const arranques = [];
  function FakeQr(id, opcionesQr) {
    this.elemento = id;
    this.opciones = opcionesQr;
    this.camara = null;
    this.config = null;
  }
  FakeQr.prototype.start = function (camara, config) {
    this.camara = camara;
    this.config = config;
    arranques.push(this);
    if (op.fallarFacingMode && typeof camara === 'object' && !camara.deviceId) {
      return Promise.reject(new Error('OverconstrainedError'));
    }
    return Promise.resolve(null);
  };
  FakeQr.prototype.stop = function () { return Promise.resolve(); };
  FakeQr.prototype.clear = function () { };
  FakeQr.prototype.getRunningTrackCameraCapabilities = function () {
    return {
      torchFeature: function () {
        return { isSupported: function () { return false; }, apply: function () { return Promise.resolve(); } };
      },
    };
  };
  const llamadasGetCameras = [];
  FakeQr.getCameras = function () {
    llamadasGetCameras.push(true);
    return Promise.resolve(Object.prototype.hasOwnProperty.call(op, 'camaras') ? op.camaras : CAMARAS);
  };

  let pistaVideo = op.pistaVideo || null;
  const lectorEl = crear('reader');
  lectorEl.querySelector = function (sel) {
    if (sel === 'video' && op.conVideo) {
      return {
        srcObject: {
          getVideoTracks: function () { return pistaVideo ? [pistaVideo] : []; },
          getTracks: function () { return pistaVideo ? [pistaVideo] : []; },
        },
      };
    }
    return null;
  };
  if (op.fallarStop) {
    FakeQr.prototype.stop = function () { return Promise.reject(new Error('stop failed')); };
  }

  const nav = {};
  if (op.enumerateDevices) {
    const dispositivos = (Object.prototype.hasOwnProperty.call(op, 'camaras') ? op.camaras : CAMARAS)
      .map(function (c) { return { kind: 'videoinput', deviceId: c.id, label: c.label || '' }; });
    nav.mediaDevices = {
      enumerateDevices: function () { return Promise.resolve(dispositivos); },
    };
  }

  const sandbox = {
    console: console,
    document: {
      getElementById: crear,
      querySelectorAll: function () { return []; },
      addEventListener: function () { },
      createElement: function () { return crear('nuevo_' + Math.random()); },
    },
    window: {}, setInterval: function () { return 0; }, setTimeout: function () { return 0; },
    fetch: fetch,
    Option: function (t, v) { this.text = t; this.value = v; },
    navigator: nav,
    localStorage: almacen,
    Html5Qrcode: FakeQr,
    Html5QrcodeSupportedFormats: { QR_CODE: 'QR_CODE' },
  };
  vm.createContext(sandbox);
  const html = fs.readFileSync(FUENTE, 'utf8');
  const bloques = html.match(/<script>[\s\S]*?<\/script>/g) || [];
  const codigo = bloques[bloques.length - 1].replace(/^<script>/, '').replace(/<\/script>$/, '');
  vm.runInContext(codigo, sandbox, { filename: 'index.html' });
  return {
    ctx: sandbox, dom: crear, llamadas: llamadas, arranques: arranques,
    almacen: almacen, llamadasGetCameras: llamadasGetCameras,
  };
}
function leer(ctx, expr) { return vm.runInContext(expr, ctx); }
const esperar = () => new Promise(function (r) { setTimeout(r, 0); });
async function asentar() { for (let i = 0; i < 5; i++) await esperar(); }

test('arranque: la cámara trasera viaja dentro de videoConstraints', async () => {
  const c = cargar();
  c.ctx.iniciarEscaneo();
  await asentar();

  const qr = c.arranques[0];
  assert.ok(qr, 'arrancó el lector sobre #reader');
  assert.strictEqual(qr.elemento, 'reader');
  // Los objetos vienen del contexto vm: se comparan campo por campo.
  assert.strictEqual(qr.camara.facingMode, 'environment');
  assert.deepStrictEqual(Object.keys(qr.camara), ['facingMode']);
  const vc = qr.config.videoConstraints;
  assert.strictEqual(vc.facingMode, 'environment',
    'con videoConstraints presente la librería ignora el primer argumento: la trasera debe ir acá');
  assert.strictEqual(vc.deviceId, undefined, 'sin cámara elegida no se fija deviceId');
  assert.strictEqual(vc.focusMode, undefined,
    'focusMode en getUserMedia no es compatible con iOS Safari y se aplica solo tras iniciar');
  assert.strictEqual(vc.width.ideal, 1280);
  assert.strictEqual(vc.height.ideal, 720);
  assert.strictEqual(qr.config.fps, 15);
  assert.strictEqual(typeof qr.config.qrbox, 'function', 'el visor sigue proporcional');
});

test('desplegable: solo trasera y delantera, marca la trasera aunque haya una frontal guardada', async () => {
  const c = cargar({ guardada: 'id-frontal', enumerateDevices: true });
  c.ctx.iniciarEscaneo();
  await asentar();

  const select = c.dom('cam-select');
  assert.strictEqual(select.style.display, 'block');
  assert.strictEqual(select.innerHTML,
    '<option value="environment">Cámara trasera</option><option value="user">Cámara delantera</option>',
    'no se listan los lentes del celular (el iPhone expone 7 y varios fallan)');
  assert.strictEqual(select.value, 'environment');
  assert.strictEqual(c.llamadasGetCameras.length, 0,
    'no llama a Html5Qrcode.getCameras() con la cámara abierta para no interrumpir el stream en iOS');
});

test('una sola cámara: no muestra el desplegable ni falla', async () => {
  const c = cargar({ camaras: [{ id: 'unica', label: 'camera2 0, facing back' }], enumerateDevices: true });
  c.ctx.iniciarEscaneo();
  await asentar();
  assert.notStrictEqual(c.dom('cam-select').style.display, 'block');
});

test('cambio de cámara: delantera y vuelta a trasera por facingMode dentro de videoConstraints', async () => {
  const c = cargar({ enumerateDevices: true });
  c.ctx.iniciarEscaneo();
  await asentar();

  c.dom('cam-select').value = 'user';
  c.ctx.cambiarCamara();
  await asentar();
  let qr = c.arranques[c.arranques.length - 1];
  assert.strictEqual(c.arranques.length, 2, 'reinició el lector una vez');
  assert.strictEqual(qr.camara.facingMode, 'user');
  assert.strictEqual(qr.config.videoConstraints.facingMode, 'user');
  assert.strictEqual(qr.config.videoConstraints.deviceId, undefined);
  assert.strictEqual(c.dom('cam-select').value, 'user');

  c.dom('cam-select').value = 'environment';
  c.ctx.cambiarCamara();
  await asentar();
  qr = c.arranques[c.arranques.length - 1];
  assert.strictEqual(qr.config.videoConstraints.facingMode, 'environment');
  assert.strictEqual(c.dom('cam-select').value, 'environment');
});

test('enfoque continuo: se aplica solo si la pista lo soporta y se omite en iOS sin focusMode', async () => {
  const aplicadasAndroid = [];
  const cAndroid = cargar({
    conVideo: true,
    enumerateDevices: true,
    pistaVideo: {
      getCapabilities: function () { return { focusMode: ['continuous', 'manual'] }; },
      applyConstraints: function (c) { aplicadasAndroid.push(c); return Promise.resolve(); },
      stop: function () { },
    },
  });
  cAndroid.ctx.iniciarEscaneo();
  await asentar();
  assert.strictEqual(aplicadasAndroid.length, 1);
  assert.strictEqual(aplicadasAndroid[0].advanced[0].focusMode, 'continuous');

  const aplicadasIos = [];
  const cIos = cargar({
    conVideo: true,
    enumerateDevices: true,
    pistaVideo: {
      getCapabilities: function () { return {}; },
      applyConstraints: function (c) { aplicadasIos.push(c); return Promise.resolve(); },
      stop: function () { },
    },
  });
  cIos.ctx.iniciarEscaneo();
  await asentar();
  assert.strictEqual(aplicadasIos.length, 0);
});

test('cambio de cámara: si stop() falla igual detiene pistas activas antes de reabrir', async () => {
  let detenidas = 0;
  const c = cargar({
    conVideo: true,
    fallarStop: true,
    enumerateDevices: true,
    pistaVideo: {
      getCapabilities: function () { return {}; },
      applyConstraints: function () { return Promise.resolve(); },
      stop: function () { detenidas++; },
    },
  });
  c.ctx.iniciarEscaneo();
  await asentar();
  c.dom('cam-select').value = 'user';
  c.ctx.cambiarCamara();
  await asentar();
  assert.strictEqual(detenidas, 1, 'detuvo la pista residual antes de abrir la siguiente cámara');
  assert.strictEqual(c.arranques.length, 2);
});

test('reintento: cae en la trasera del listado, no en la última cámara', async () => {
  const c = cargar({
    fallarFacingMode: true,
    camaras: [
      { id: 'id-trasera', label: 'camera2 0, facing back' },
      { id: 'id-frontal', label: 'camera2 1, facing front' },
    ],
  });
  c.ctx.iniciarEscaneo();
  await asentar();

  assert.strictEqual(c.arranques.length, 2, 'reintentó una vez');
  assert.strictEqual(c.arranques[0].config.videoConstraints.facingMode, 'environment');
  assert.strictEqual(c.arranques[1].config.videoConstraints.deviceId, 'id-trasera',
    'la última del listado era la frontal');
});

test('sin etiquetas: no descarta cámaras y tolera listas sin trasera declarada', () => {
  const c = cargar();
  assert.strictEqual(leer(c.ctx, 'mejorCamaraTrasera([{id:"a"},{id:"b"}]).id'), 'b');
  assert.strictEqual(leer(c.ctx, 'mejorCamaraTrasera([{id:"solo",label:"camera2 1, facing front"}]).id'), 'solo');
  assert.strictEqual(leer(c.ctx, 'mejorCamaraTrasera([])'), null);
  assert.strictEqual(leer(c.ctx, 'esCamaraFrontal({label:"camera2 1, facing front"})'), true);
  assert.strictEqual(leer(c.ctx, 'esCamaraFrontal({label:"camera2 0, facing back"})'), false);
  assert.strictEqual(leer(c.ctx, 'esCamaraFrontal({})'), false, 'sin etiqueta no se descarta');
});
