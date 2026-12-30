"use strict";
const LANGUAGES = {
  uk: {name:"Українська", example:"Привіт! Як справи? Бажаю чудового дня."},
  en: {name:"Англійська", example:"Hello! How are you? Have a wonderful day."},
  pl: {name:"Польська", example:"Cześć! Jak się masz? Życzę miłego dnia."},
  de: {name:"Німецька", example:"Hallo! Wie geht es dir? Ich wünsche dir einen schönen Tag."},
  es: {name:"Іспанська", example:"¡Hola! ¿Cómo estás? Que tengas un buen día."},
  fr: {name:"Французька", example:"Bonjour ! Comment vas-tu ? Passe une belle journée."},
  it: {name:"Італійська", example:"Ciao! Come stai? Ti auguro una buona giornata."},
  pt: {name:"Португальська", example:"Olá! Como estás? Desejo-te um ótimo dia."},
  cs: {name:"Чеська", example:"Ahoj! Jak se máš? Přeji ti krásný den."},
  ru: {name:"Російська", example:"Привет! Как дела? Желаю отличного дня."}
};
const MAX_CHARS = 2000;
const MAX_BYTES = 500;
const API = "https://api.mymemory.translated.net/get";
const el = id => document.getElementById(id);
const sourceLang = el("sourceLang"), targetLang = el("targetLang");
const source = el("sourceText"), target = el("targetText");
const translateBtn = el("translateBtn"), copyBtn = el("copyBtn"), clearBtn = el("clearBtn");
let controller = null;

for (const select of [sourceLang, targetLang]) {
  for (const [code, {name}] of Object.entries(LANGUAGES)) {
    const option = new Option(name, code);
    select.add(option);
  }
}
sourceLang.value = "uk";
targetLang.value = "en";

function status(message, type = "") {
  const node = el("status");
  node.textContent = message;
  node.dataset.type = type;
}
function updateUI() {
  el("counter").textContent = `${source.value.length} / ${MAX_CHARS}`;
  el("resultCounter").textContent = `${target.value.length} симв.`;
  source.lang = sourceLang.value;
  target.lang = targetLang.value;
  clearBtn.disabled = !source.value;
  copyBtn.disabled = !target.value;
  translateBtn.disabled = !!controller || !source.value.trim();
  translateBtn.classList.toggle("busy", !!controller);
  translateBtn.replaceChildren(document.createTextNode(controller ? "Перекладаю…" : "Перекласти "),
    Object.assign(document.createElement("span"), {textContent: controller ? "" : "→"}));
  translateBtn.setAttribute("aria-busy", String(!!controller));
}
function invalidate() {
  if (controller) controller.abort();
  controller = null;
  target.value = "";
  status(source.value.trim() ? "Натисніть «Перекласти», щоб отримати результат." : "Виберіть мови та введіть текст.");
  updateUI();
}

// Split at whitespace where possible, without exceeding the API's 500 UTF-8 byte limit.
function splitText(text) {
  const encoder = new TextEncoder();
  const pieces = [];
  let rest = text;
  while (rest.length) {
    // Preserve line breaks and other leading whitespace between submitted segments.
    const leading = rest.match(/^\s+/u);
    if (leading) {
      pieces.push({value: leading[0], translate:false});
      rest = rest.slice(leading[0].length);
      continue;
    }
    const lineEnd = rest.search(/[\r\n]/u);
    const line = lineEnd === -1 ? rest : rest.slice(0, lineEnd);
    let count = 0, end = 0, lastSpace = -1;
    for (const point of line) {
      const size = encoder.encode(point).length;
      if (count + size > MAX_BYTES) break;
      if (/\s/u.test(point)) lastSpace = end;
      count += size;
      end += point.length;
    }
    const cut = end < line.length && lastSpace > 0 ? lastSpace : end;
    const chunk = line.slice(0, cut);
    const trimmed = chunk.trimEnd();
    if (trimmed) pieces.push({value:trimmed, translate:true});
    if (chunk.length > trimmed.length) pieces.push({value:chunk.slice(trimmed.length), translate:false});
    rest = rest.slice(cut);
  }
  return pieces;
}

function decodeEntities(text) {
  // Decode entities only, never insert the translation into the DOM as markup.
  return text.replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/gi, entity => {
    const decoder = document.createElement("textarea");
    decoder.innerHTML = entity;
    return decoder.value;
  });
}
class TranslationError extends Error {}

async function translateSegment(text, from, to, signal) {
  const url = new URL(API);
  url.search = new URLSearchParams({q:text, langpair:`${from}|${to}`, mt:"1"}).toString();
  const response = await fetch(url, {signal, cache:"no-store"});
  if (response.status === 429) throw new TranslationError("Ліміт запитів MyMemory вичерпано. Спробуйте пізніше.");
  if (!response.ok) throw new TranslationError("Сервіс перекладу тимчасово недоступний. Спробуйте пізніше.");
  const data = await response.json();
  if (data.quotaFinished === true || data.quotaFinished === "true" || Number(data.responseStatus) === 429)
    throw new TranslationError("Ліміт запитів MyMemory вичерпано. Спробуйте пізніше.");
  if (Number(data.responseStatus) !== 200 || typeof data.responseData?.translatedText !== "string")
    throw new TranslationError("Не вдалося перекласти цей текст. Перевірте мови або повторіть спробу.");
  return decodeEntities(data.responseData.translatedText);
}
async function translate() {
  const text = source.value;
  if (!text.trim() || controller) return;
  const from = sourceLang.value, to = targetLang.value;
  target.value = "";
  if (from === to) {
    target.value = text;
    status("Мови однакові — текст не змінено.", "success");
    updateUI();
    return;
  }
  const request = new AbortController();
  controller = request;
  const timer = setTimeout(() => request.abort("timeout"), 45000);
  updateUI();
  status("Виконується переклад…");
  try {
    const parts = splitText(text);
    const total = parts.filter(part => part.translate).length;
    let done = 0;
    const translated = [];
    for (const part of parts) {
      if (request.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (part.translate) {
        status(total > 1 ? `Перекладаємо частину ${++done} з ${total}…` : "Виконується переклад…");
        translated.push(await translateSegment(part.value, from, to, request.signal));
      } else translated.push(part.value);
    }
    if (controller !== request) return;
    target.value = translated.join("");
    status("Переклад готовий.", "success");
  } catch (error) {
    if (controller !== request) return;
    if (request.signal.aborted) status("Час очікування вичерпано. Спробуйте ще раз.", "error");
    else status(error instanceof TranslationError ? error.message : "Не вдалося підключитися до MyMemory. Перевірте інтернет і повторіть спробу.", "error");
  } finally {
    clearTimeout(timer);
    if (controller === request) {
      controller = null;
      updateUI();
    }
  }
}

source.addEventListener("input", invalidate);
sourceLang.addEventListener("change", invalidate);
targetLang.addEventListener("change", invalidate);
translateBtn.addEventListener("click", translate);
clearBtn.addEventListener("click", () => {source.value = ""; invalidate(); source.focus();});
el("exampleBtn").addEventListener("click", () => {source.value = LANGUAGES[sourceLang.value].example; invalidate(); source.focus();});
el("swapBtn").addEventListener("click", () => {
  const oldText = source.value, oldResult = target.value;
  [sourceLang.value, targetLang.value] = [targetLang.value, sourceLang.value];
  if (oldResult) {
    source.value = oldResult.slice(0, MAX_CHARS);
    invalidate();
    if (oldResult.length <= MAX_CHARS) {
      target.value = oldText; 
      status("Мови поміняно місцями. Можна перекласти текст у зворотному напрямку.", "success");
    } else status("Результат перевищує 2000 символів: текст скорочено до ліміту.", "error");
    updateUI();
  } else {
    invalidate();
  }
});
copyBtn.addEventListener("click", async () => {
  if (!target.value) return;
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(target.value);
    else throw new Error("Clipboard unavailable");
    status("Переклад скопійовано.", "success");
  } catch {
    target.focus();
    target.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch {}
    status(copied ? "Переклад скопійовано." : "Текст виділено. Натисніть Ctrl+C або Cmd+C, щоб скопіювати.", copied ? "success" : "");
  }
});
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    translate();
  }
});
updateUI();
