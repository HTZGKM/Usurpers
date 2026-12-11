/* Dining suggestions describe a draft. The customer application owns all actions. */
(() => {
  "use strict";
  const topics = globalThis.DiningKnowledge;
  const helpText = ["Tell me your meal budget and party size, or the date, time and party size for a table.", "可以告诉我用餐预算和人数，或告诉我订座所需的日期、到店时间和人数。"];
  let providerAvailable = true;
  const smallNumbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
  const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
  const unitsPattern = smallNumbers.slice(1,10).join("|");
  const belowHundred = `(?:(?:${tens.join("|")})(?:[ -]+(?:${unitsPattern}))?|${smallNumbers.join("|")})`;
  const belowThousand = `(?:(?:${unitsPattern}|a)[ -]+hundred(?:[ -]+(?:and[ -]+)?${belowHundred})?|${belowHundred})`;
  const cardinal = new RegExp(`\\b(?:${belowThousand}[ -]+thousand(?:[ -]+(?:and[ -]+)?${belowThousand})?|${belowThousand})\\b`, "g");
  function englishNumber(phrase) {
    let total = 0, group = 0;
    for (const word of phrase.split(/[ -]+/)) {
      if (word === "and") continue;
      if (word === "hundred") group *= 100;
      else if (word === "thousand") { total += group * 1000; group = 0; }
      else if (word === "a") group += 1;
      else if (tens.includes(word)) group += (tens.indexOf(word) + 2) * 10;
      else group += smallNumbers.indexOf(word);
    }
    return String(total + group);
  }
  function chineseNumber(word) {
    const digits = "零一二三四五六七八九";
    let value = 0, digit = 0;
    for (const ch of word.replace(/两/g, "二")) {
      if (ch === "百" || ch === "十") {value += (digit || 1) * (ch === "百" ? 100 : 10); digit = 0;}
      else digit = digits.indexOf(ch);
    }
    return value + digit;
  }
  function dayOffset(today, offset) {
    const date = new Date(today + "T12:00:00Z");
    if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0,10) !== today) return undefined;
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0,10);
  }
  function local(text, context, zh, today) {
    const matchTopic = Object.keys(topics).find(key => topics[key].match.test(text));
    if (matchTopic) return {intent:"info", answer:topics[matchTopic][zh ? "zh" : "en"]};
    if (/[$€£]|\b(?:usd|eur|gbp|dollars?)\b|美元|欧元|英镑/i.test(text)) {
      return {intent:"info",answer:zh ? "菜单以人民币计价。请告诉我换算后的人民币预算。" : "Menu prices are in yuan. What budget would you like to use in CNY?"};
    }
    if (/(?:预算|budget|[¥￥])\s*(?:[¥￥]\s*)?-\s*\d|[−-]\d+(?:\.\d+)?\s*(?:元|块|yuan|rmb)/i.test(text)) {
      return {intent:"info",answer:zh ? "请输入大于零的人民币预算。" : "Please enter a positive budget in yuan."};
    }
    const s = text.toLowerCase().replace(cardinal, englishNumber)
      .replace(/\b(\d+) point ([0-9](?: [0-9])?)\b/g, (_, whole, digits) => whole+"."+digits.replace(" ",""))
      .replace(/(\d),(?=\d{3}\b)/g,"$1")
      .replace(/[零一二两三四五六七八九十百]+(?=\s*(?:个?人|位|名|点|时|分|元|块|圆))/g, chineseNumber);
    const result = {};
    const guests = s.match(/(\d+)\s*(?:guests?|people|persons?|diners?|of us|位|名|个?人)/) || s.match(/\b(?:for|party of)\s+(\d+)\b(?!\s*(?:yuan|rmb|元|:))/);
    if (guests) result.guests = Number(guests[1]);
    if (/\b(?:minus|negative)\s+[¥￥]?\s*\d/.test(s)) return {intent:"info",answer:zh ? "请输入大于零的人民币预算。" : "Please enter a positive budget in yuan."};
    const amount = s.match(/(?:[¥￥]|budget(?:\s+(?:is|of))?|spend(?:\s+up to)?|under|within|最多|预算|人均)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)(?!\d|\.\d|\s*(?:guests?|people|diners?|minutes?|hours?|位|人))/) || s.match(/(\d+(?:\.\d{1,2})?)\s*(?:yuan|rmb|cny|元|块|圆)/);
    if (amount) {
      const perPerson = /人均|每人|per (?:person|guest)|\d(?:\s*(?:yuan|rmb|cny))?\s+each\b|\beach\s+(?:can\s+)?spend/.test(s);
      const count = result.guests || context.guests;
      if (perPerson && !count) return {intent:"meal",answer:zh ? "人均预算对应几位用餐？请一起告诉我人数和人均预算。" : "How many diners? Please include the party size and per-person budget."};
      result.budget = Math.round(Number(amount[1]) * (perPerson ? count : 1) * 100) / 100;
    }
    const iso = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (iso) result.date = dayOffset(iso[1], 0);
    else if (/后天|day after tomorrow/.test(s)) result.date = dayOffset(today, 2);
    else if (/明天|明早|明晚|tomorrow/.test(s)) result.date = dayOffset(today, 1);
    else if (/今天|今晚|今早|today|tonight/.test(s)) result.date = today;
    else {
      const weekdays = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
      const en = s.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
      const cn = s.match(/(?:周|星期)([日天一二三四五六])/);
      if (en || cn) {
        const day = new Date(today+"T12:00:00Z").getUTCDay();
        const target = en ? weekdays.indexOf(en[1]) : "日一二三四五六".indexOf(cn[1].replace("天","日"));
        const offset = /下周|下星期/.test(s) ? 7 - (day+6)%7 + (target+6)%7 : (target-day+7)%7;
        result.date = dayOffset(today, offset || (/next/.test(s) ? 7 : 0));
      }
    }
    const clock = s.match(/(\d{1,2})\s*[:：]\s*(\d{2})\s*(am|pm)?/) || s.match(/(\d{1,2})\s*(点|时)\s*(半|\d{1,2}分?)?/) || s.match(/\b(\d{1,2})\s*(am|pm)\b/);
    if (clock) {
      let hour = Number(clock[1]);
      const minute = clock[2] === "点" || clock[2] === "时" ? (clock[3] === "半" ? 30 : parseInt(clock[3],10) || 0) : (/^\d+$/.test(clock[2]) ? Number(clock[2]) : 0);
      if ((/pm\b|晚|下午|evening/.test(s)) && hour < 12) hour += 12;
      else if (hour === 12 && /am\b|凌晨/.test(s)) hour = 0;
      if (hour <= 23 && minute < 60) result.time = String(hour).padStart(2,"0") + ":" + String(minute).padStart(2,"0");
    }
    const preferences = [["burger",/burger|汉堡/],["pizza",/pizza|披萨|比萨/],["drinks",/drinks?|饮料/],["sides",/sides?|小食/]].filter(([,pattern]) => pattern.test(s));
    if (preferences.length) result.preference = preferences.length === 1 ? preferences[0][0] : "mixed";
    if (/vegetarian|vegan|halal|kosher|gluten|without|no (?:meat|cheese|pork|beef|onions?)|不吃|不要|素食|清真|忌口/.test(s)) result.preference = "restricted";
    if (/book|reserv|table for|订座|订位|预订|预约|桌位/.test(s)) return {intent:"booking",...result};
    if (amount || result.preference || /recommend|meal|budget|menu|food|spend|推荐|点菜|搭配|预算/.test(s)) return {intent:"meal",...result};
    if (result.date || result.time) return {intent:context.intent === "meal" ? "meal" : "booking",...result};
    if (result.guests && ["booking","meal"].includes(context.intent)) return {intent:context.intent,...result};
    return {intent:"help", answer:helpText[zh ? 1 : 0]};
  }
  async function parse(text, context = {}) {
    const input = String(text || "").trim();
    const zh = /[\u3400-\u9fff]/.test(input) || context.locale === "zh";
    const today = context.today || new Date(Date.now()+28800000).toISOString().slice(0,10);
    if (!input || input.length > 360) return {intent:"help",answer:helpText[zh ? 1 : 0]};
    const result = local(input, context, zh, today);
    const needsInterpretation = result.intent === "help" ||
      (result.intent === "booking" && (!result.date || !result.time || !result.guests)) ||
      (result.intent === "meal" && (!result.budget || !result.guests) && !result.answer && result.preference !== "restricted");
    if (!needsInterpretation || context.signedIn !== true || !providerAvailable || typeof restaurantRequest !== "function") return result;
    try {
      const activeIntent = ["booking","meal"].includes(context.intent) ? context.intent : "";
      const {plan,enabled} = await restaurantRequest("/assistant/interpret", {message:input, today, active_intent:activeIntent}, "POST", AbortSignal.timeout(40000));
      if (enabled === false) providerAvailable = false;
      if (!plan || (result.intent !== "help" && plan.intent !== result.intent)) return result;
      if (result.intent === "help" && activeIntent === "meal" && plan.intent === "booking") return result;
      if (plan.intent === "info" && Object.hasOwn(topics,plan.topic)) return {intent:"info",answer:topics[plan.topic][zh ? "zh" : "en"]};
      if (["meal","booking"].includes(plan.intent)) {
        // Only a budget grounded in the customer's wording can fund a draft.
        const fields = Object.fromEntries(["date","time","guests","preference"].filter(k => plan[k] != null).map(k => [k,plan[k]]));
        return {...fields,...(result.intent === "help" ? {} : result),intent:plan.intent};
      }
    } catch { /* Offline, timed out or unavailable. Local help remains available. */ }
    return result;
  }
  function meal(dishes, {budget, guests, preference = "mixed"} = {}) {
    const none = reason => ({lines:[],total:0,reason});
    if (!Number.isFinite(budget) || budget <= 0 || !Number.isInteger(guests) || guests < 1 || guests > 99) return none("missing-details");
    if (!["mixed","burger","pizza","drinks","sides"].includes(preference)) return none("unsupported-preference");
    const limit = Math.floor(budget*100 + 1e-7);
    const options = Array.from(dishes || []).filter(d => d && d.key && !d.sold && Number.isFinite(d.price) && d.price > 0)
      .map(d => ({...d,cents:Math.round(d.price*100)})).filter(d => d.cents > 0)
      .sort((a,b) => a.cents-b.cents || String(a.key).localeCompare(String(b.key)));
    const mains = options.filter(d => preference === "mixed" ? ["pizza","burger"].includes(d.category) : d.category === preference);
    if (!mains.length) return none("no-match");
    // Offer shared pizzas explicitly in the meal draft. Burgers, sides and
    // drinks are counted individually. This is a suggested serving policy.
    const portions = candidate => candidate.category === "pizza" ? 2 : 1;
    const minCost = [0];
    for (let people=1; people<=guests; people++) {
      minCost.push(Math.min(...mains.map(d => d.cents + minCost[Math.max(0,people-portions(d))])));
    }
    if (minCost[guests] > limit) return none("no-match");
    let spent = 0;
    const counts = new Map();
    function add(d) {counts.set(d.key,(counts.get(d.key)||0)+1); spent += d.cents;}
    for (let people=guests; people>0;) {
      const candidates = mains.filter(d => spent+d.cents+minCost[Math.max(0,people-portions(d))] <= limit);
      candidates.sort((a,b) => (counts.get(a.key)||0)-(counts.get(b.key)||0));
      add(candidates[0]);
      people -= portions(candidates[0]);
    }
    if (!["drinks","sides"].includes(preference)) {
      for (const category of ["sides","drinks"]) {
        const extra = options.find(d => d.category === category && spent+d.cents<=limit);
        if (extra) add(extra);
      }
    }
    return {lines:Array.from(counts, ([key,quantity]) => ({key,quantity})), total:spent/100};
  }
  globalThis.DiningPlanner = Object.freeze({parse,meal});
})();
