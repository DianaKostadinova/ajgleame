// Shared by every page: the demo key from the page's own link, kept on every link and API call,
// and the page language (Macedonian by default, English one click away in the header).
(function () {
  "use strict";
  const KEY = new URLSearchParams(location.search).get("key") || "";

  // ---- language --------------------------------------------------------------------------------
  // The pages are written in English; elements with data-i18n="<key>" (and data-i18n-alt /
  // data-i18n-title) get the Macedonian below when the language is mk. Scripts use AJ.t(en, mk).
  // Switching stores the choice and reloads, so everything a script wrote earlier changes too.
  let LANG = "mk";
  try { LANG = localStorage.getItem("aj_lang") || "mk"; } catch (e) { /* storage off */ }
  if (new URLSearchParams(location.search).get("lang") === "en") LANG = "en";
  if (new URLSearchParams(location.search).get("lang") === "mk") LANG = "mk";

  const MK = {
    "index.title": "Ај гледаме · Цртани и серии на македонски",
    "demo.title": "Демо · Ај гледаме",
    "logo.alt": "Англиски зборови влегуваат во дрво и излегуваат на македонски",
    "nav.how": "Како работи",
    "nav.install": "Инсталирај",
    "nav.demo": "Демо",
    "nav.get": "Земи ја екстензијата",
    "hero.h1": "Омилените серии, <em>сега на македонски.</em>",
    "hero.lead": "Децата и сите што не зборуваат англиски <b class=\"hl\">повеќе не мора да се откажуваат</b> од цртаните и сериите што ги сакаат. Речиси ништо не се синхронизира на македонски, а <b class=\"hl\">титловите не помагаат</b> на дете што уште не чита, ниту на баба што не го знае јазикот. AJgledame <b class=\"hl\">ја преведува секоја реплика</b> и ја изговара со <b class=\"hl\">македонски глас</b>, навреме, додека гледате.",
    "hero.try": "▶ Пробај демо",
    "hero.get": "⬇ Земи ја екстензијата",
    "hero.note": "Демото работи тука во прелистувачот, <b class=\"hl\">без инсталација</b>.",
    "bubble.hear": "Пушти го клипот со македонски глас",
    "bubble.orig": "🔇 оригиналниот звук се исклучува додека се слуша македонската реплика",
    "bubble.press": "Кликни и гледај на македонски",
    "bubble.credit": "Клип: Friends, од официјалниот YouTube канал на TBS. Македонските реплики се наши.",
    "demo2.h2": "Пробајте веднаш, без инсталација",
    "demo2.lead": "Изберете цртан и <b class=\"hl\">пуштете го</b>, со вклучен звук. Македонскиот глас доаѓа <b class=\"hl\">сам</b>.",
    "demo2.note": "Демо: овие цртани се <b class=\"hl\">синхронизирани однапред</b>, со посебно внимание, па се пуштаат веднаш. Со екстензијата, <b class=\"hl\">секоја серија</b> се синхронизира додека гледате.",
    "use.realTag": "Пример: екстензијата за Chrome во акција",
    "use.real2": "Говор пред американскиот Конгрес (C-SPAN).",
    "use.real3": "Интервју за Vogue.",
    "use.real4": "Старо ТВ интервју.",
    "use.real5": "Сосема прво видео на YouTube.",
    "use.prev": "Претходно видео",
    "use.next": "Следно видео",
    "use.real": "Вистинска снимка на YouTube: прво оригиналот на англиски, потоа еден клик на копчето AJ горе десно и зборува македонски.",
    "how.h2": "Како работи",
    "how.1h": "Ги чита титловите",
    "how.1p": "Екстензијата ги зема <b class=\"hl\">англиските титлови</b> што Netflix или YouTube веќе ги праќаат за епизодата. Самото видео не се допира.",
    "how.2h": "Преведува како што се зборува",
    "how.2p": "Македонски јазичен модел секоја реплика ја претвора во <b class=\"hl\">краток, говорен македонски</b>, како што навистина се зборува, и го избира <b class=\"hl\">тонот</b>: радосно, луто, тажно, исплашено или шепот.",
    "how.3h": "Ја изговара навреме",
    "how.3p": "Македонски глас ја кажува секоја реплика <b class=\"hl\">токму кога зборува ликот</b>, а оригиналниот звук се стишува. <b class=\"hl\">Второто гледање е веднаш</b>.",
    "install.h2": "Земи ја екстензијата",
    "install.p": "За <b class=\"hl\">Chrome на компјутер</b>. Сè уште ја нема во Chrome Web Store, па се инсталира рачно, за <b class=\"hl\">околу една минута</b>.",
    "install.dl": "⬇ Симни extension.zip",
    "install.note": "<b class=\"hl\">Ништо не се пишува</b>: екстензијата веќе ги знае серверот и демо клучот.",
    "install.1": "Симни го <code>extension.zip</code> и отпакувај го.",
    "install.2": "Отвори <code>chrome://extensions</code> во ново јазиче.",
    "install.3": "Вклучи <b>Developer mode</b> (горе десно).",
    "install.4": "Кликни <b>Load unpacked</b> и избери ја отпакуваната папка.",
    "install.5": "Отвори цртан, серија или филм на Netflix или YouTube што има англиски титлови. AJgledame почнува да го синхронизира на македонски.",
    "foot.1": "Направено на хакатон. Превод: <a href=\"https://huggingface.co/vezilka-ai/mk-gemma-4-e4b-it\">vezilka-ai/mk-gemma-4-e4b-it</a>. Глас: <a href=\"https://huggingface.co/h-gajdov/omnivoice-mk-all-full-lr1e-5\">OmniVoice Macedonian</a> (CC-BY-NC, некомерцијален прототип).",
    "foot.2": "Гласовите се од базата на говор на <a href=\"https://huggingface.co/vezilka-ai\">Vezilka</a> (CC-BY-4.0).",
    "nav.use": "Како се користи",
    "use.h2": "Како се користи",
    "use.lead": "Откако ќе ја инсталирате, <b class=\"hl\">нема ништо за подесување</b>. Отворете цртан, серија или филм, <b class=\"hl\">пуштете го</b> и следете го копчето AJ на плеерот.",
    "use.a1": "Пуштете епизода",
    "use.a2": "AJ ја синхронизира секоја реплика на македонски, со исклучен оригинален звук",
    "use.a3": "Кликнете на AJ за да го исклучите или вклучите",
    "use.1h": "Пуштете го цртанот",
    "use.1p": "Отворете епизода на Netflix или видео на YouTube што има англиски титлови. Горе десно на плеерот се појавува мало копче AJ. Титловите не мора да бидат вклучени.",
    "use.2h": "Следете го копчето AJ",
    "use.2p": "Покажува докаде стигнала синхронизацијата. Со клик на него го вклучувате или исклучувате македонскиот глас за тоа видео.",
    "use.s1": "ги бара титловите",
    "use.s2": "колку реплики се готови",
    "use.s3": "целата епизода е спремна",
    "use.s4": "исклучено, кликнете за да се вклучи",
    "use.s5": "нешто не е во ред, застанете со глувчето за да прочитате зошто",
    "use.3h": "Изберете глас",
    "use.3p": "Кликнете на иконата AJgledame во лентата на Chrome (под парчето сложувалка; закачете ја за да ви биде пред очи) и изберете глас: машки глас од 1 до 4 или женски глас од 1 до 4. Серверот и клучот се веќе пополнети: оставете ги така.",
    "use.goodH": "Добро е да знаете",
    "use.g1": "<b>Паузирајте и премотувајте слободно.</b> Паузата ја запира и македонската реплика, а по премотување продолжува од новото место.",
    "use.g2": "Оригиналниот звук се исклучува додека се слуша македонската реплика и се враќа меѓу репликите.",
    "use.g3": "Првото гледање се синхронизира додека гледате, па некоја реплика на почетокот може да се пропушти. При второто гледање сите реплики се веднаш таму.",
    "use.g4": "Реклами на YouTube: копчето пишува „чекам да заврши рекламата“ и почнува кога рекламата ќе заврши.",
    "use.g5": "Не се најдени титлови? Отворете го прозорчето на екстензијата и вчитајте фајл со титлови (.vtt, .srt, .ttml) рачно.",
    "use.g6": "Ако копчето пишува „серверот не одговара“, серверот се рестартира. Продолжете да гледате: ќе продолжи само.",
    "use.g7": "Засега само Chrome на компјутер (не на телефон или ТВ апликации). Не сакате ништо да инсталирате? Пробајте го <a href=\"youtube.html\">демото на YouTube</a>.",
    "demo.intro": "Цртан со англиски титлови, синхронизиран на македонски реплика по реплика. Пушти го цртанот, со вклучен звук: македонскиот глас доаѓа сам.",
    "demo.lineHere": "Тука се појавува македонската реплика додека се слуша.",
    "demo.start": "▶ Почни синхронизација",
    "demo.voice": "Глас",
    "demo.hear": "🔊 Слушни го гласот",
    "demo.hearTip": "Пушти неколку секунди од избраниот глас",
    "demo.learn": "🎧 Научи ги гласовите",
    "demo.learnTip": "Пушти го цртанот еднаш со споделен звук, за демото да знае кој ја кажува секоја реплика",
    "demo.dubbing": "Синхронизација",
    "demo.waiting": "Се чека видеото…",
    "demo.cartoons": "Цртани",
  };

  /** The English or the Macedonian, by the page language. */
  function t(en, mk) { return LANG === "mk" && mk ? mk : en; }

  function translatePage() {
    document.documentElement.lang = LANG;
    if (LANG !== "mk") return;
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const mk = MK[el.dataset.i18n];
      if (mk) { if (el.tagName === "TITLE") document.title = mk; else el.innerHTML = mk; }
    });
    for (const attr of ["alt", "title"]) {
      document.querySelectorAll(`[data-i18n-${attr}]`).forEach((el) => {
        const mk = MK[el.getAttribute(`data-i18n-${attr}`)];
        if (mk) el.setAttribute(attr, mk);
      });
    }
  }

  /** EN | MK at the right end of the header, after the server status; a click stores the choice and reloads. */
  function languageSwitch() {
    const nav = document.querySelector(".top nav");
    if (!nav) return;
    const box = document.createElement("span");
    box.className = "lang";
    for (const code of ["en", "mk"]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = code.toUpperCase();
      b.setAttribute("aria-pressed", String(code === LANG));
      b.title = code === "en" ? "English" : "Македонски";
      b.addEventListener("click", () => {
        if (code === LANG) return;
        try { localStorage.setItem("aj_lang", code); } catch (e) { /* storage off */ }
        // a real reload: setting location.href to the same page with a #section only scrolls
        const u = new URL(location.href);
        if (u.searchParams.has("lang")) { u.searchParams.delete("lang"); location.replace(u.href); }
        else location.reload();
      });
      box.append(b);
    }
    nav.append(box);
  }

  /** url with ?key= added (relative urls stay relative). */
  function withKey(url) {
    if (!KEY) return url;
    const u = new URL(url, location.href);
    u.searchParams.set("key", KEY);
    return u.origin === location.origin ? u.pathname + u.search + u.hash : u.href;
  }

  /** fetch() against our server, with the key as ?key= and X-AJ-Key. Throws on HTTP errors. */
  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (KEY) headers["X-AJ-Key"] = KEY;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      options = { ...options, body: JSON.stringify(options.json) };
    }
    const res = await fetch(withKey(path), { ...options, headers });
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json()).detail || ""; } catch (e) { /* not json */ }
      const err = new Error(detail || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  /** Add the key to every same-site link on the page. */
  function keepKeyOnLinks(root = document) {
    if (!KEY) return;
    root.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || /^[a-z]+:/i.test(href)) return;
      a.setAttribute("href", withKey(href));
    });
  }

  /** Fill every .status element from /health. */
  async function showHealth() {
    const els = document.querySelectorAll(".status");
    if (!els.length) return;
    let text = t("Server offline", "Серверот не работи"), cls = "error";
    try {
      const h = await api("/health");
      if (h.models === "ready") {
        text = h.fake ? t("Server ready (fake voices)", "Серверот е спремен (лажни гласови)") : t("Server ready", "Серверот е спремен");
        cls = "ready";
      } else if (h.models === "loading") {
        text = t("Models loading…", "Моделите се вчитуваат…"); cls = "loading"; setTimeout(showHealth, 5000);
      } else { text = t("Models failed to load", "Моделите не се вчитаа"); }
    } catch (e) {
      if (e.status === 401) text = t("Open this page with its ?key= link", "Отвори ја страницата со нејзиниот ?key= линк");
    }
    els.forEach((el) => { el.textContent = text; el.className = "status " + cls; });
  }

  window.AJ = { KEY, LANG, t, withKey, api, keepKeyOnLinks, showHealth };
  document.addEventListener("DOMContentLoaded", () => {
    translatePage(); languageSwitch(); keepKeyOnLinks(); showHealth();
  });
})();
