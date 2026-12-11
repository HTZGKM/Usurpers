/* Customer-facing restaurant facts and the phrases that identify them.
 * Update both translations when restaurant policy changes. */
globalThis.DiningKnowledge = Object.freeze({
  delivery: {
    match: /\bdeliver(?:y|ies|ed|ing|s)?\b|\btake[\s-]?(?:away|out)\b|\bpick[\s-]?up\b|\bcarry[\s-]?out\b|\bfor collection\b|\bto[ -]go\b(?!\s+(?:to|there|for|out)\b)|外卖|外送|配送|送餐|送到家|打包|自取/i,
    en: "The website currently accepts dine-in orders. The planned 24-hour delivery service is still in development. Ask the front desk about takeaway or collection.",
    zh: "网站目前支持堂食点单。24 小时配送服务仍在建设中，打包或自取请向前台咨询。",
  },
  about: {
    match: /about (?:the restaurant|double portion)|what is double portion|餐厅介绍|餐厅特色|这是什么餐厅/i,
    en: "Double Portion serves flame-grilled burgers and stone-baked pizza, with sides and drinks for the table.",
    zh: "Double Portion 主打火烤汉堡与石炉披萨，还有小食和饮品可以搭配。",
  },
  location: {
    match: /where.*(?:located|restaurant|address)|your address|餐厅在哪|餐厅地址/i,
    en: "The map on Delivery is a preview. The site does not publish a confirmed restaurant address.",
    zh: "Delivery 上的地图是展示用的，网站尚未公布可确认的餐厅地址。",
  },
  journal: {
    match: /journal|厨房故事|餐厅日志/i,
    en: "The Journal shares kitchen notes, including how the Margherita is finished and how potato and rosemary pizza is prepared.",
    zh: "Journal 收录了厨房笔记，包括玛格丽特披萨如何收尾，以及土豆迷迭香披萨如何制作。",
  },
  payment: {
    match: /pay(?:ment)?|receipt|table bill|付款|支付|结账|小票/i,
    en: "Open Your visit to see your table bill. Use Pay when available, or ask the front desk to settle it.",
    zh: "打开 Your visit 查看本桌账单。有 Pay 按钮时可以在线结账，也可以联系前台。",
  },
  queue: {
    match: /queue|waitlist|waiting list|排队|取号|叫号/i,
    en: "For a walk-in, speak to the front desk. Staff can check your place in the queue.",
    zh: "现场等位可联系前台，由工作人员核对排队进度。",
  },
  account: {
    match: /recover|forgot|reset password|找回|忘记密码/i,
    en: "Choose Forgot password on the sign-in screen to start account recovery.",
    zh: "在登录页面选择 Forgot password 开始找回账号。",
  },
  hours: {
    match: /opening hours|when.*open|meal slots|营业时间|用餐时段/i,
    en: "Booking currently lists lunch 11:00–14:00 and dinner 17:00–19:00 or 19:00–21:00. Check Book a table for availability.",
    zh: "目前可选午餐 11:00–14:00，晚餐 17:00–19:00 或 19:00–21:00。可订情况请以 Book a table 为准。",
  },
  allergy: {
    match: /allerg|过敏/i,
    en: "Please check ingredients and cross-contact with restaurant staff before ordering.",
    zh: "请在下单前与餐厅工作人员核对原料及交叉接触风险。",
  },
  menu: {
    match: /what.*(?:serve|on the menu)|卖什么|有什么菜/i,
    en: "Open Menu for today's dishes, prices and availability. I can also suggest a meal within a budget.",
    zh: "打开 Menu 可以查看当前菜品、价格和供应情况，也可以告诉我预算来搭配。",
  },
  reservations: {
    match: /how.*(?:book|reserve)|如何订|怎么订/i,
    en: "In Book a table, choose your date, party size and dining time, then review the available tables.",
    zh: "打开 Book a table，选择日期、人数和用餐时段后查看可用桌位。",
  },
});
