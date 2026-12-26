// SCREENS: what the user sees and does.
const el = id => document.getElementById(id);
let items = [], sales = [], cancelled = [], payments = [], role = "staff", cancelId = null;
let team = [], showSeller = false, additions = [];
let itemCosts = [], saleCosts = [], closings = [], editId = null, lastSaleId = null;

async function load() {
  const [shops, members] = await Promise.all([api("shops?select=name,show_seller"), api("members?select=user_id,role,name")]);
  if (!shops.length) throw new Error("This login is not linked to a shop.");
  const me = JSON.parse(atob(session.access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub;
  role = members.find(m => m.user_id === me)?.role || "staff";
  const [i, s, p, a, ic, sc, dc] = await Promise.all([readAll("items", "name,id"), readAll("sales", "id"), readAll("repayments", "id"), readAll("stock_additions", "id"),
    readAll("item_costs", "item_id"), readAll("sale_costs", "sale_id"), readAll("day_closings", "id")]);
  additions = a;
  itemCosts = ic;
  saleCosts = sc;
  closings = dc;
  items = i;
  const all = s.map(x => ({ ...x, amount: Number(x.amount), date: x.created_at.slice(0, 10) }));
  sales = all.filter(x => !x.cancelled_at); // cancelled sales never count in totals
  cancelled = all.filter(x => x.cancelled_at);
  payments = p.map(x => ({ ...x, amount: Number(x.amount), date: x.created_at.slice(0, 10) }));
  el("shopName").textContent = shops[0].name;
  el("stockForm").hidden = role !== "owner";
  team = members;
  const myName = members.find(m => m.user_id === me)?.name;
  el("who").textContent = (myName ? myName + " | " : "") + (role === "owner" ? "Admin" : "Staff");
  showSeller = shops[0].show_seller;
  el("settingsTab").hidden = role !== "owner";
  el("showSeller").value = showSeller ? "yes" : "no";
  el("login").hidden = true;
  el("app").hidden = false;
  show();
}

// ---------- Helpers ----------
let toastTimer;
function toast(text, bad) {
  el("toast").textContent = (bad ? "\u26A0 " : "\u2713 ") + text;
  el("toast").className = bad ? "bad" : "";
  el("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el("toast").hidden = true, bad ? 6000 : 2500);
}
const money = n => "GH¢" + n.toFixed(2);
const total = (list, method) => list.filter(x => !method || x.method === method).reduce((t, x) => t + x.amount, 0);
const today = () => new Date().toISOString().slice(0, 10); // Ghana time is UTC
const niceDate = d => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function make(tag, text, parent) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.appendChild(node);
  return node;
}
function row(parent, cells, note, noteAt) {
  const tr = make("tr", "", parent);
  cells.forEach((text, i) => {
    const td = make("td", text, tr);
    if (note && i === noteAt) make("small", note, td);
  });
}
function personName(id) {
  const m = team.find(x => x.user_id === id);
  return m?.name || (m?.role === "owner" ? "Admin" : "Staff");
}
// A WhatsApp link. With no phone number, WhatsApp asks who to send to.
function whatsApp(link, phone, message) {
  link.href = `https://wa.me/${phone ? "233" + phone.slice(1) : ""}?text=${encodeURIComponent(message)}`;
  link.target = "_blank";
  link.rel = "noopener";
}
function receipt(link, s) {
  whatsApp(link, s.customer_phone, [
    el("shopName").textContent,
    `Receipt No. ${s.id}`,
    `${niceDate(s.created_at)}, ${s.created_at.slice(11, 16)}`,
    `${s.qty} x ${s.item_name} at ${money(Number(s.price))}`,
    `Total: ${money(s.amount)}`,
    s.method === "Credit" ? "Bought on credit" : `Paid by ${s.method}`,
    "Thank you."
  ].join("\n"));
}
function options(select, list, blank) {
  const chosen = select.value;
  select.innerHTML = "";
  make("option", blank, select).value = "";
  list.forEach(([value, text]) => make("option", text, select).value = value);
  select.value = list.some(([value]) => value === chosen) ? chosen : "";
}

function inPeriod(period, date) {
  if (period === "all") return true;
  if (period === "pick") return date.startsWith(el("month").value + "-");
  if (period === "month") return date.startsWith(today().slice(0, 7));
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - (Number(period) - 1));
  return date >= start.toISOString().slice(0, 10) && date <= today();
}

// One entry per credit customer, identified by phone number
function accounts() {
  const all = new Map();
  sales.filter(s => s.method === "Credit").forEach(s => {
    const a = all.get(s.customer_phone) || { phone: s.customer_phone, name: s.customer_name, credit: 0, paid: 0 };
    a.credit += s.amount;
    all.set(a.phone, a);
  });
  payments.forEach(p => { if (all.has(p.customer_phone)) all.get(p.customer_phone).paid += p.amount; });
  return [...all.values()].map(a => ({ ...a, left: Math.round((a.credit - a.paid) * 100) / 100 }));
}

// ---------- Screens ----------
function show() {
  showHome(); showSaleForm(); showStock(); showDebts(); showRepayments(); showRecords(); showClosing();
}

// Profit is for the owner only. Sales without a cost price are left out.
function showProfit(list, card, value, note) {
  const owner = role === "owner";
  el(card).hidden = !owner;
  const costs = new Map(saleCosts.map(c => [c.sale_id, Number(c.cost)]));
  const known = list.filter(s => costs.has(s.id));
  el(value).textContent = money(known.reduce((t, s) => t + s.amount - costs.get(s.id) * s.qty, 0));
  const missing = list.length - known.length;
  el(note).textContent = owner && missing ? `Profit leaves out ${missing} sale(s) with no cost price.` : "";
}

function showHome() {
  const sold = sales.filter(s => s.date === today());
  const repaid = payments.filter(p => p.date === today());
  const cash = total(sold, "Cash") + total(repaid, "Cash");
  const momo = total(sold, "MoMo") + total(repaid, "MoMo");
  el("homeSales").textContent = money(total(sold));
  el("homeReceived").textContent = money(cash + momo);
  el("homeCash").textContent = money(cash);
  el("homeMomo").textContent = money(momo);
  el("homeCredit").textContent = money(total(sold, "Credit"));
  el("homeOwed").textContent = money(accounts().reduce((t, a) => t + a.left, 0));
  showProfit(sold, "homeProfitCard", "homeProfit", "homeProfitNote");
}

function showSaleForm() {
  options(el("item"), items.map(i => [i.id, `${i.name} (${i.qty} left)`]), "Choose item");
  preview();
  const last = sales.find(s => s.id === lastSaleId);
  el("receiptLink").hidden = !last;
  if (last) receipt(el("receiptLink"), last);
}
function preview() {
  const item = items.find(i => i.id === el("item").value);
  el("price").value = item ? Number(item.price).toFixed(2) : "";
  el("preview").textContent = "Total: " + money(item ? Number(item.price) * Number(el("qty").value) : 0);
}

function showStock() {
  el("stockList").innerHTML = "";
  el("itemNames").innerHTML = "";
  items.forEach(i => {
    make("option", "", el("itemNames")).value = i.name;
    row(el("stockList"), [i.name, i.received, i.qty, Number(i.price).toFixed(2), (i.qty * i.price).toFixed(2)],
      i.qty <= i.low ? "\u26A0 Running low" : "", 0);
    if (role !== "owner") return;
    const button = make("button", "Edit", el("stockList").lastChild.children[0]);
    button.type = "button";
    button.className = "small";
    button.addEventListener("click", () => askEdit(i));
  });
  el("stockValue").textContent = items.reduce((t, i) => t + i.qty * i.price, 0).toFixed(2);

  const low = items.filter(i => i.qty <= i.low);
  el("restockList").innerHTML = "";
  if (!low.length) row(el("restockList"), ["Nothing is running low."]);
  low.forEach(i => row(el("restockList"), [i.name, `${i.qty} left`]));
  el("restockShare").hidden = !low.length;
  whatsApp(el("restockShare"), null,
    [`Restock list, ${el("shopName").textContent}`, ...low.map(i => `- ${i.name} (${i.qty} left)`)].join("\n"));

  el("addedList").innerHTML = "";
  if (!additions.length) row(el("addedList"), ["No stock added yet."]);
  [...additions].reverse().forEach(a => row(el("addedList"),
    [`${niceDate(a.created_at)}, ${a.created_at.slice(11, 16)}`, items.find(i => i.id === a.item_id)?.name || "", "+" + a.qty, Number(a.price).toFixed(2)]));
}

function showDebts() {
  const owing = accounts().filter(a => a.left > 0);
  options(el("debtor"), owing.map(a => [a.phone, `${a.name} (${a.phone})`]), "Choose customer");
  el("owing").innerHTML = "";
  owing.forEach(a => {
    row(el("owing"), [a.name, money(a.left)], a.phone, 0);
    whatsApp(make("a", "Send reminder", el("owing").lastChild.children[0]), a.phone,
      `Hello ${a.name}, this is a friendly reminder from ${el("shopName").textContent}. Your balance is ${money(a.left)}. Thank you.`);
  });
}

function showRepayments() {
  const words = el("search").value.trim().toLowerCase();
  const all = accounts();
  const match = a => (a.name + " " + a.phone).toLowerCase().includes(words);
  const shown = payments.filter(p => inPeriod(el("repayPeriod").value, p.date) &&
    all.some(a => a.phone === p.customer_phone && match(a)));
  el("repayCash").textContent = money(total(shown, "Cash"));
  el("repayMomo").textContent = money(total(shown, "MoMo"));

  el("customers").innerHTML = "";
  if (!shown.length) el("customers").textContent = "No repayments found.";
  const newest = [...shown].reverse();
  new Set(newest.map(p => p.customer_phone)).forEach(phone => {
    const a = all.find(x => x.phone === phone);
    const card = make("details", "", el("customers"));
    const head = make("summary", a.name, card);
    make("span", a.left > 0 ? `Owes ${money(a.left)}` : "Fully paid", head).className = a.left > 0 ? "status" : "status clear";
    make("p", `${phone} | Total credit ${money(a.credit)} | Total paid ${money(a.paid)}`, card);
    const table = make("table", "", card);
    newest.filter(p => p.customer_phone === phone)
      .forEach(p => row(table, [niceDate(p.date), p.method, money(p.amount)],
        showSeller ? (team.find(m => m.user_id === p.received_by)?.role === "owner" ? "Received" : "Received by " + personName(p.received_by)) : "", 0));
    const message = `Hello ${a.name}, you have paid ${money(a.paid)} of ${money(a.credit)}. Balance: ${money(a.left)}. Thank you.`;
    const link = make("a", "Send statement on WhatsApp", card);
    link.href = `https://wa.me/233${phone.slice(1)}?text=${encodeURIComponent(message)}`;
    link.target = "_blank";
    link.rel = "noopener";
  });
}

function showRecords() {
  const period = el("period").value;
  el("month").hidden = period !== "pick";
  if (!el("month").value) el("month").value = today().slice(0, 7);
  const records = sales.filter(s => inPeriod(period, s.date));
  const repaid = total(payments.filter(p => inPeriod(period, p.date)));
  el("allSales").textContent = money(total(records));
  el("received").textContent = money(total(records, "Cash") + total(records, "MoMo") + repaid);
  el("cashTotal").textContent = money(total(records, "Cash"));
  el("momoTotal").textContent = money(total(records, "MoMo"));
  el("creditTotal").textContent = money(total(records, "Credit"));
  el("repaid").textContent = money(repaid);
  showProfit(records, "profitCard", "profit", "profitNote");

  const view = el("view").value;
  const chosen = records.filter(s => view === "All" || s.method === view);
  el("list").innerHTML = "";
  [...chosen].reverse().forEach(s => {
    row(el("list"), [niceDate(s.date), s.item_name, s.qty, s.amount.toFixed(2)],
      s.method + (s.customer_name ? ` - ${s.customer_name}` : "") +
      (showSeller ? ` | Sold by ${personName(s.sold_by)}` : ""), 1);
    receipt(make("a", "Receipt", el("list").lastChild.children[1]), s);
    if (role !== "owner") return;
    const button = make("button", "Cancel", el("list").lastChild.children[1]);
    button.type = "button";
    button.className = "small";
    button.addEventListener("click", () => askCancel(s));
  });

  el("cancelledList").innerHTML = "";
  const gone = cancelled.filter(s => inPeriod(period, s.date) && (view === "All" || s.method === view));
  if (!gone.length) row(el("cancelledList"), ["None in this period."]);
  [...gone].reverse().forEach(s => row(el("cancelledList"),
    [niceDate(s.date), `${s.qty} x ${s.item_name} (${s.method})`, s.amount.toFixed(2)],
    "Reason: " + s.cancel_reason + (showSeller ? ` | Sold by ${personName(s.sold_by)}` : ""), 1));
  el("footTotal").textContent = total(chosen).toFixed(2);
}

function askCancel(sale) {
  cancelId = sale.id;
  el("cancelForm").reset();
  el("cancelWhat").textContent = `Cancel ${sale.qty} x ${sale.item_name}, ${money(sale.amount)} (${sale.method})?`;
  el("cancelForm").hidden = false;
  el("cancelForm").scrollIntoView({ behavior: "smooth", block: "center" });
}

function askEdit(item) {
  editId = item.id;
  el("editName").value = item.name;
  el("editPrice").value = Number(item.price).toFixed(2);
  el("editLow").value = item.low;
  const cost = itemCosts.find(c => c.item_id === item.id);
  el("editCost").value = cost ? Number(cost.cost).toFixed(2) : "";
  el("editForm").hidden = false;
  el("editForm").scrollIntoView({ behavior: "smooth", block: "center" });
}

function closingResult(counted, expected) {
  const difference = Math.round((counted - expected) * 100) / 100;
  if (!difference) return "Correct";
  return difference > 0 ? `Extra ${money(difference)}` : `Short ${money(-difference)}`;
}

function showClosing() {
  const sold = sales.filter(s => s.date === today());
  const repaid = payments.filter(p => p.date === today());
  el("expectedCash").textContent = money(total(sold, "Cash") + total(repaid, "Cash"));
  el("expectedMomo").textContent = money(total(sold, "MoMo") + total(repaid, "MoMo"));

  el("closings").innerHTML = "";
  if (!closings.length) el("closings").textContent = "No closings yet.";
  [...closings].reverse().forEach(c => {
    const lines = ["Cash", "MoMo"].map(method => {
      const key = method.toLowerCase();
      const counted = Number(c["counted_" + key]), expected = Number(c["expected_" + key]);
      return `${method}: expected ${money(expected)}, counted ${money(counted)}. ${closingResult(counted, expected)}`;
    });
    const title = `${niceDate(c.created_at)}, ${c.created_at.slice(11, 16)}`;
    const card = make("details", "", el("closings"));
    make("summary", title, card);
    lines.forEach(line => make("p", line, card));
    if (c.note) make("p", "Note: " + c.note, card);
    if (showSeller) make("p", "Closed by " + personName(c.closed_by), card);
    const message = [`${el("shopName").textContent} closing, ${title}`, ...lines, c.note ? "Note: " + c.note : ""].join("\n").trim();
    const share = make("a", "Share on WhatsApp", card);
    share.href = "https://wa.me/?text=" + encodeURIComponent(message);
    share.target = "_blank";
    share.rel = "noopener";
  });
}

// ---------- Actions ----------
// One save at a time, so a double tap cannot record a sale twice
function onSave(formId, work, done) {
  el(formId).addEventListener("submit", async event => {
    event.preventDefault();
    const button = el(formId).querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      await work();
      el(formId).reset();
      toast(done);
      await load().catch(() => toast("Saved. Open the menu and pick a page to see it."));
    } catch (error) {
      toast("Not saved. " + error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  el(formId).addEventListener("invalid", () => toast("Not saved. Check the highlighted box.", true), true);
}

onSave("saleForm", async () => {
  const credit = el("method").value === "Credit";
  const name = el("customer").value.trim();
  const phone = el("phone").value.replace(/\s/g, "");
  if (credit && !name) throw new Error("Enter the customer's name.");
  if (credit && !/^0\d{9}$/.test(phone)) throw new Error("Phone number must be 10 digits, starting with 0.");
  lastSaleId = await api("rpc/record_sale", {
    p_item: el("item").value, p_qty: Number(el("qty").value), p_method: el("method").value,
    p_name: credit ? name : null, p_phone: credit ? phone : null
  });
  el("creditFields").hidden = true;
  el("phoneHint").textContent = "";
}, "Sale saved");

onSave("stockForm", () => api("rpc/save_item_with_cost", {
  p_name: el("stockName").value.trim(), p_price: Number(el("stockPrice").value),
  p_added: Number(el("stockQty").value), p_low: Number(el("stockLow").value), p_cost: el("stockCost").value ? Number(el("stockCost").value) : null
}), "Stock saved");

onSave("editForm", async () => {
  await api("rpc/edit_item", {
    p_item: editId, p_name: el("editName").value.trim(), p_price: Number(el("editPrice").value),
    p_low: Number(el("editLow").value), p_cost: el("editCost").value ? Number(el("editCost").value) : null
  });
  el("editForm").hidden = true;
}, "Item updated");
el("closeEdit").addEventListener("click", () => el("editForm").hidden = true);

onSave("closeForm", () => api("rpc/close_day", {
  p_cash: Number(el("countCash").value), p_momo: Number(el("countMomo").value), p_note: el("closeNote").value.trim()
}), "Day closed");

onSave("payForm", () => api("rpc/record_repayment", {
  p_phone: el("debtor").value, p_amount: Number(el("paid").value), p_method: el("paidBy").value
}), "Repayment saved");

onSave("settingsForm", () => api("rpc/set_show_seller", {
  p_show: el("showSeller").value === "yes"
}), "Settings saved");

onSave("cancelForm", async () => {
  await api("rpc/cancel_sale", { p_sale: cancelId, p_reason: el("reason").value.trim() });
  el("cancelForm").hidden = true;
}, "Sale cancelled and stock returned");
el("keepSale").addEventListener("click", () => el("cancelForm").hidden = true);

el("login").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    keep(await send("/auth/v1/token?grant_type=password", { email: el("email").value.trim(), password: el("password").value }));
    el("password").value = "";
    setPasswords(["password"], "showPw", false);
    await load();
    toast("Login successful. You are logged in as " + (role === "owner" ? "Admin." : "Staff."));
  } catch (error) {
    toast(error.message, true);
  }
});

// ---------- Show or hide passwords ----------
function setPasswords(ids, buttonId, visible) {
  ids.forEach(id => el(id).type = visible ? "text" : "password");
  el(buttonId).setAttribute("aria-label", visible ? "Hide password" : "Show password");
  el(buttonId).setAttribute("aria-pressed", visible);
}
el("showPw").addEventListener("click", () => setPasswords(["password"], "showPw", el("password").type === "password"));
el("showNewPw").addEventListener("click", () => setPasswords(["pw1", "pw2"], "showNewPw", el("pw1").type === "password"));

// ---------- Forgotten password ----------
el("forgot").addEventListener("click", async () => {
  const email = el("email").value.trim();
  if (!email || !el("email").checkValidity()) return toast("Type your email first, then tap Forgot password.", true);
  el("forgot").disabled = true;
  try {
    const back = encodeURIComponent(location.origin + location.pathname);
    await send("/auth/v1/recover?redirect_to=" + back, { email });
    toast("If that email has an account, a reset link is on its way.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    el("forgot").disabled = false;
  }
});

// The emailed link opens the app with a one-time token after the #
const link = new URLSearchParams(location.hash.slice(1));
const resetToken = link.get("type") === "recovery" ? link.get("access_token") : null;
if (location.hash) history.replaceState(null, "", location.pathname);
if (resetToken) {
  el("login").hidden = true;
  el("newpw").hidden = false;
} else if (link.get("error_description")) {
  toast(link.get("error_description") + ". Request a new link.", true);
}

el("newpw").addEventListener("submit", async event => {
  event.preventDefault();
  if (el("pw1").value !== el("pw2").value) return toast("The two passwords do not match.", true);
  try {
    await send("/auth/v1/user", { password: el("pw1").value }, resetToken, "PUT");
    keep(null);
    el("newpw").reset();
    setPasswords(["pw1", "pw2"], "showNewPw", false);
    el("newpw").hidden = true;
    el("login").hidden = false;
    toast("Password changed. Log in with the new one.");
  } catch (error) {
    toast(error.message, true);
  }
});

el("logout").addEventListener("click", async () => {
  try { await send("/auth/v1/logout", {}, session.access); } catch {}
  signOut();
});

// Records update by themselves: when you change page or come back to the app
function refresh() {
  if (session && !el("app").hidden) load().catch(e => toast(e.message, true));
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

function openMenu(open) {
  el("menu").hidden = !open;
  el("burger").setAttribute("aria-expanded", open);
}
el("burger").addEventListener("click", () => openMenu(el("menu").hidden));

const tabs = document.querySelectorAll("nav button[data-page]");
tabs.forEach(tab => tab.addEventListener("click", () => {
  tabs.forEach(t => { el(t.dataset.page).hidden = t !== tab; t.removeAttribute("aria-current"); });
  tab.setAttribute("aria-current", "page");
  openMenu(false);
  show();
  refresh();
}));

el("item").addEventListener("change", preview);
el("qty").addEventListener("input", preview);
el("method").addEventListener("change", () => el("creditFields").hidden = el("method").value !== "Credit");
el("phone").addEventListener("input", () => {
  const p = el("phone").value.replace(/\s/g, "");
  el("phoneHint").textContent = !p || /^0\d{9}$/.test(p) ? ""
    : p[0] !== "0" ? "The number must start with 0."
    : /\D/.test(p) ? "Use numbers only." : `${p.length} of 10 digits.`;
});
["period", "month", "view"].forEach(id => el(id).addEventListener("change", showRecords));
el("repayPeriod").addEventListener("change", showRepayments);
el("search").addEventListener("input", showRepayments);

if (session && !resetToken) load().catch(e => toast(e.message, true));
