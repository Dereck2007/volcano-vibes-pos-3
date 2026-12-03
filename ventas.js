(function(){
  "use strict";
  const {
    CRC, escapeHtml, monthKey, getOpenDay, loadDay, loadArchive, loadExpenseDay, loadExpenseArchive,
    getMonthRows, getSalesReportingMonth, getExpenseReportingMonth, getOpenDaySales, getOpenDayExpenses,
    getSalesPaymentTotals, loadClosures,
    loadInvestmentContributions, registerInvestmentContribution,
    editInvestmentContributionDescription, annulInvestmentContribution
  } = window.VV;

  let day = loadDay();
  let investmentContributions = [];
  let investmentLoadError = null;
  let cashCloseEntries = [];
  let unsubscribeCashClose = null;

  /* ---------- Reloj ---------- */
  function tickClock(){
    const now = new Date();
    const fecha = now.toLocaleDateString("es-CR", { day: "2-digit", month: "2-digit", year: "numeric" });
    const hora = now.toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    document.getElementById("clockNow").textContent = fecha + " " + hora;
  }
  tickClock();
  setInterval(tickClock, 1000);

  /* ---------- Tabs ---------- */
  const tabDay = document.getElementById("tabDay");
  const tabMonth = document.getElementById("tabMonth");
  const panelDay = document.getElementById("panelTablaDia");
  const panelMonth = document.getElementById("panelHistorico");

  function setTab(tab){
    tabDay.classList.toggle("tab--active", tab === "day");
    tabMonth.classList.toggle("tab--active", tab === "month");
    tabDay.setAttribute("aria-selected", tab === "day");
    tabMonth.setAttribute("aria-selected", tab === "month");
    panelDay.style.display = tab === "day" ? "" : "none";
    panelMonth.style.display = tab === "month" ? "" : "none";
  }
  tabDay.addEventListener("click", () => setTab("day"));
  tabMonth.addEventListener("click", () => setTab("month"));

  /* ---------- Datos base del reporte ---------- */
  const sumTotal = list => list.reduce((s, i) => s + (Number(i.total) || 0), 0);

  function paymentKey(sale){
    const method = String(sale.paymentMethod || "").toLowerCase();
    if(method === "cash" || method === "efectivo") return "cash";
    if(method === "card" || method === "tarjeta") return "card";
    if(method === "sinpe") return "sinpe";
    if(method === "split" || method === "combined") return "split";
    return "unclassified";
  }
  function paymentLabel(sale){
    const key = paymentKey(sale);
    if(key === "split"){
      const labels = { cash: "Efectivo", card: "Tarjeta", sinpe: "SINPE" };
      const methods = Object.entries(sale.paymentAmounts || {})
        .filter(([, amount]) => Number(amount) > 0)
        .map(([method]) => labels[method])
        .filter(Boolean);
      return methods.length ? "Combinado (" + methods.join(" + ") + ")" : "Combinado";
    }
    return key === "cash" ? "Efectivo"
      : key === "card" ? "Tarjeta"
        : key === "sinpe" ? "SINPE" : "Sin método";
  }
  function getTodaySales(){ return getOpenDaySales(); }

  function getMonthSales(){
    const month = monthKey(getOpenDay().businessDate);
    const closuresByDayId = getSalesClosuresByDayId();
    return loadArchive().concat(loadDay().items)
      .filter(item => getSalesReportingMonth(item, closuresByDayId) === month);
  }

  const salesHistoryShift = document.getElementById("salesHistoryShift");
  const salesHistoryMethod = document.getElementById("salesHistoryMethod");
  const salesMonthFilter = document.getElementById("salesMonthFilter");
  let lastHistoryCurrentMonth = "";

  function getAllSales(){
    const records = new Map();
    loadArchive().concat(loadDay().items).forEach(sale => {
      const fallbackKey = JSON.stringify([
        sale.dayId, sale.businessDate, sale.invoiceNumber, sale.time, sale.product, sale.qty,
        sale.unit, sale.total, sale.paymentMethod, sale.ts
      ]);
      const key = sale.id ? "id:" + sale.id
        : sale.operationId ? "operation:" + JSON.stringify([
          sale.operationId, sale.invoiceNumber, sale.product || sale.name, sale.qty,
          sale.unit, sale.total, sale.paymentMethod, sale.time, sale.ts
        ])
          : "legacy:" + fallbackKey;
      if(!records.has(key)) records.set(key, sale);
    });
    return Array.from(records.values());
  }

  function getSalesClosuresByDayId(){
    return new Map(loadClosures()
      .filter(closure => closure && closure.dayId)
      .map(closure => [closure.dayId, closure]));
  }

  function saleHistoryShiftChoices(sales){
    const choices = new Map();
    loadClosures().forEach(closure => {
      if(!closure || !closure.dayId) return;
      choices.set(closure.dayId, {
        id: closure.dayId,
        businessDate: closure.businessDate || "",
        openedAt: Number(closure.openedAt) || 0,
        isOpen: false
      });
    });
    sales.forEach(sale => {
      const businessDate = sale.businessDate || sale.date || "";
      const id = sale.dayId || (businessDate ? "legacy-" + businessDate : "");
      if(!id || choices.has(id)) return;
      choices.set(id, { id, businessDate, openedAt: Number(sale.openedAt) || 0, isOpen: false });
    });
    const open = getOpenDay();
    if(open && open.id && open.id !== "loading"){
      choices.set(open.id, {
        id: open.id,
        businessDate: open.businessDate || "",
        openedAt: Number(open.openedAt) || 0,
        isOpen: true
      });
    }
    return Array.from(choices.values()).sort((a, b) =>
      Number(b.openedAt) - Number(a.openedAt)
      || String(b.businessDate).localeCompare(String(a.businessDate))
    );
  }

  function groupSalesByInvoice(sales){
    const groups = new Map();
    sales.forEach((sale, index) => {
      const saleId = sale.invoiceNumber || sale.operationId || sale.id || "sale-" + index;
      const group = groups.get(saleId) || {
        id: saleId,
        invoiceNumber: sale.invoiceNumber || sale.operationId || sale.id || "—",
        method: paymentKey(sale),
        methodLabel: paymentLabel(sale),
        timestamp: Number(sale.ts) || Date.parse(sale.createdAt) || 0,
        lines: [],
        total: 0
      };
      group.lines.push(sale);
      group.total += Number(sale.total) || 0;
      group.timestamp = Math.max(group.timestamp, Number(sale.ts) || Date.parse(sale.createdAt) || 0);
      groups.set(saleId, group);
    });
    return Array.from(groups.values()).sort((a, b) => b.timestamp - a.timestamp);
  }

  function renderSalesHistory(){
    const sales = getAllSales();
    const shifts = saleHistoryShiftChoices(sales);
    const previousShift = salesHistoryShift.value;
    salesHistoryShift.replaceChildren();
    if(!shifts.length){
      const option = document.createElement("option");
      option.value = "";
      option.textContent = window.VV.hasCloudSnapshot() ? "No hay turnos disponibles" : "Esperando Firestore…";
      salesHistoryShift.appendChild(option);
      salesHistoryShift.disabled = true;
    }else{
      salesHistoryShift.disabled = false;
      shifts.forEach(shift => {
        const option = document.createElement("option");
        option.value = shift.id;
        const date = displayBusinessDate(shift.businessDate);
        const openedAt = shift.openedAt
          ? new Date(shift.openedAt).toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
          : "—";
        option.textContent = `${shift.isOpen ? "Turno actual" : "Turno anterior"} · ${date} · ${openedAt}`;
        salesHistoryShift.appendChild(option);
      });
      salesHistoryShift.value = shifts.some(shift => shift.id === previousShift)
        ? previousShift : shifts[0].id;
    }

    const selectedShiftId = salesHistoryShift.value;
    const selectedMethod = salesHistoryMethod.value;
    const allShiftSales = sales.filter(sale => {
      const businessDate = sale.businessDate || sale.date || "";
      const shiftId = sale.dayId || (businessDate ? "legacy-" + businessDate : "");
      return shiftId === selectedShiftId;
    });
    const groups = groupSalesByInvoice(allShiftSales)
      .filter(group => !selectedMethod || group.method === selectedMethod);

    const methodLabels = {
      cash: "Efectivo",
      card: "Tarjeta",
      sinpe: "SINPE",
      split: "Pago combinado",
      unclassified: "Sin método"
    };
    const totals = new Map();
    groups.forEach(group => {
      const summary = totals.get(group.method) || {
        label: methodLabels[group.method] || group.methodLabel,
        count: 0,
        lines: 0,
        amount: 0
      };
      summary.count += 1;
      summary.lines += group.lines.length;
      summary.amount += group.total;
      totals.set(group.method, summary);
    });

    const totalsBody = document.querySelector("#salesHistoryTotals tbody");
    totalsBody.replaceChildren();
    Array.from(totals.values()).sort((a, b) => a.label.localeCompare(b.label, "es"))
      .forEach(summary => {
        const row = document.createElement("tr");
        [summary.label, String(summary.count), String(summary.lines), CRC(summary.amount)].forEach((value, index) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          if(index > 0) cell.className = index === 3 ? "num money" : "num";
          row.appendChild(cell);
        });
        totalsBody.appendChild(row);
      });
    if(groups.length){
      const totalRow = document.createElement("tr");
      totalRow.className = "sales-history-total-row";
      const totalAmount = groups.reduce((sum, group) => sum + group.total, 0);
      const totalLines = groups.reduce((sum, group) => sum + group.lines.length, 0);
      ["Total", String(groups.length), String(totalLines), CRC(totalAmount)].forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if(index > 0) cell.className = index === 3 ? "num money" : "num";
        totalRow.appendChild(cell);
      });
      totalsBody.appendChild(totalRow);
    }
    document.getElementById("emptySalesHistoryTotals").style.display = totals.size ? "none" : "block";

    const detailsBody = document.querySelector("#salesHistoryDetails tbody");
    detailsBody.replaceChildren();
    groups.forEach(group => group.lines.forEach(sale => {
      const row = document.createElement("tr");
      const date = sale.businessDate || sale.date || "";
      const values = [
        displayBusinessDate(date),
        sale.time || (sale.ts ? new Date(Number(sale.ts)).toLocaleTimeString("es-CR", {
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }) : "—"),
        group.invoiceNumber,
        sale.product || sale.name || "—",
        String(Number(sale.qty) || 0),
        group.methodLabel,
        CRC(Number(sale.total) || 0)
      ];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if(index === 4) cell.className = "num";
        if(index === 6) cell.className = "num money";
        row.appendChild(cell);
      });
      detailsBody.appendChild(row);
    }));
    document.getElementById("emptySalesHistoryDetails").style.display = groups.length ? "none" : "block";
  }

  function renderMonthHistory(){
    const sales = getAllSales();
    const currentMonth = monthKey(getOpenDay().businessDate);
    const closuresByDayId = getSalesClosuresByDayId();
    const months = new Set([currentMonth]);
    sales.forEach(sale => {
      const reportMonth = getSalesReportingMonth(sale, closuresByDayId);
      if(reportMonth) months.add(reportMonth);
    });
    const monthChoices = Array.from(months).sort((a, b) => b.localeCompare(a));
    const monthChanged = lastHistoryCurrentMonth && lastHistoryCurrentMonth !== currentMonth;
    const selectedMonth = !monthChanged && monthChoices.includes(salesMonthFilter.value)
      ? salesMonthFilter.value : currentMonth;
    lastHistoryCurrentMonth = currentMonth;
    salesMonthFilter.replaceChildren();
    monthChoices.forEach(month => {
      const [year, monthNumber] = month.split("-").map(Number);
      const option = document.createElement("option");
      option.value = month;
      option.textContent = new Date(year, monthNumber - 1, 1)
        .toLocaleDateString("es-CR", { month: "long", year: "numeric" });
      salesMonthFilter.appendChild(option);
    });
    salesMonthFilter.value = selectedMonth;

    const monthLabel = getSalesMonthLabel(selectedMonth);
    document.getElementById("histSub").textContent =
      "Ventas agrupadas por producto durante " + monthLabel + ".";

    const rows = getSalesProductSummary(getSalesForMonth(selectedMonth));
    const monthBody = document.querySelector("#tableMonth tbody");
    monthBody.replaceChildren();
    rows.forEach(item => {
      const tr = document.createElement("tr");
      [item.product, String(item.qty), CRC(item.total)].forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if(index > 0) cell.className = index === 2 ? "num money" : "num";
        tr.appendChild(cell);
      });
      monthBody.appendChild(tr);
    });
    const emptyMonth = document.getElementById("emptyMonth");
    emptyMonth.textContent = window.VV.hasCloudSnapshot()
      ? "No hay ventas registradas durante " + monthLabel + "."
      : "No se recibieron datos de Firestore.";
    emptyMonth.style.display = rows.length ? "none" : "block";
  }

  function getSalesForMonth(month){
    const closuresByDayId = getSalesClosuresByDayId();
    return getAllSales().filter(sale => getSalesReportingMonth(sale, closuresByDayId) === month);
  }

  function getSalesProductSummary(sales){
    const rowsByProduct = new Map();
    sales.forEach(sale => {
      const product = sale.product || sale.name || "Sin nombre";
      const row = rowsByProduct.get(product) || { product, qty: 0, total: 0 };
      row.qty += Number(sale.qty) || 0;
      row.total += Number(sale.total) || 0;
      rowsByProduct.set(product, row);
    });
    return Array.from(rowsByProduct.values()).sort((a, b) => b.total - a.total);
  }

  function getSalesMonthLabel(month){
    const [year, monthNumber] = month.split("-").map(Number);
    return new Date(year, monthNumber - 1, 1)
      .toLocaleDateString("es-CR", { month: "long", year: "numeric" });
  }

  salesHistoryShift.addEventListener("change", renderSalesHistory);
  salesHistoryMethod.addEventListener("change", renderSalesHistory);
  salesMonthFilter.addEventListener("change", renderMonthHistory);
  function uniqueExpenseRecords(records){
    const seen = new Set();
    return records.filter(item => {
      const id = item && (item.id || item.operationId);
      if(!id) return true;
      if(seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  function getTodayExpenses(){
    return uniqueExpenseRecords(getOpenDayExpenses())
      .sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  }
  function getMonthExpenses(){
    const month = monthKey(getOpenDay().businessDate);
    const closuresByDayId = new Map(loadClosures()
      .filter(closure => closure && closure.dayId)
      .map(closure => [closure.dayId, closure]));
    return uniqueExpenseRecords(loadExpenseArchive().concat(loadExpenseDay().items)
      .filter(item => getExpenseReportingMonth(item, closuresByDayId) === month))
      .sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  }
  function expenseReportRow(expense){
    const date = expense.businessDate || expense.date || "";
    const timestamp = Number(expense.ts) || Date.parse(expense.createdAt);
    const derivedDate = date || (Number.isFinite(timestamp) && timestamp
      ? new Date(timestamp).getFullYear() + "-" + String(new Date(timestamp).getMonth() + 1).padStart(2, "0")
        + "-" + String(new Date(timestamp).getDate()).padStart(2, "0")
      : "");
    return {
      date: derivedDate,
      time: expense.time || "",
      description: expense.product || expense.description || expense.concept || expense.name || "",
      category: expense.category || expense.categoryName || expense.cat || "",
      qty: Number(expense.qty) || 0,
      amount: Number(expense.total) || 0
    };
  }

  function localDateKey(value){
    const date = value && typeof value.toDate === "function" ? value.toDate() : new Date(Number(value));
    if(!Number.isFinite(date.getTime())) return "";
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0")
      + "-" + String(date.getDate()).padStart(2, "0");
  }
  function getInvestmentReportingMonth(contribution, closuresByDayId){
    let closure = contribution.dayId && closuresByDayId.get(contribution.dayId);
    if(!closure && Number(contribution.creadoEn) > 0){
      const matchingClosures = Array.from(closuresByDayId.values()).filter(item => {
        const openedAt = Number(item.openedAt) || 0;
        const closedAt = Number(item.closedAt) || 0;
        const createdAt = Number(contribution.creadoEn);
        return openedAt > 0 && closedAt > 0 && createdAt >= openedAt && createdAt <= closedAt;
      });
      if(matchingClosures.length === 1) closure = matchingClosures[0];
    }
    const closedDate = closure && closure.closedAt ? localDateKey(closure.closedAt) : "";
    const date = closedDate || contribution.businessDate || localDateKey(contribution.fecha);
    return date ? monthKey(date) : "";
  }
  function investmentDateTimestamp(dateString){
    const [year, month, dayOfMonth] = dateString.split("-").map(Number);
    return new Date(year, month - 1, dayOfMonth, 12).getTime();
  }
  function localDateInputValue(date){
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0")
      + "-" + String(date.getDate()).padStart(2, "0");
  }
  const investmentMoney = amount => "CRC " + Math.round(Number(amount) || 0).toLocaleString("en-US");

  function refreshInvestmentContributions(){
    try{
      investmentContributions = loadInvestmentContributions();
      investmentLoadError = null;
      return true;
    }catch(err){
      investmentContributions = [];
      investmentLoadError = err;
      console.error("No se pudieron leer los aportes de inversión:", err);
      return false;
    }
  }

  function getInvestmentFinancials(){
    const businessDate = getOpenDay().businessDate;
    const currentMonth = monthKey(businessDate);
    const closuresByDayId = new Map(loadClosures()
      .filter(closure => closure && closure.dayId)
      .map(closure => [closure.dayId, closure]));
    const validContributions = investmentContributions.filter(item =>
      item && !item.anulado && Number.isSafeInteger(Number(item.monto)) && Number(item.monto) > 0);
    return {
      today: validContributions
        .filter(item => localDateKey(item.fecha) === businessDate)
        .reduce((sum, item) => sum + Number(item.monto), 0),
      month: validContributions
        .filter(item => getInvestmentReportingMonth(item, closuresByDayId) === currentMonth)
        .reduce((sum, item) => sum + Number(item.monto), 0)
    };
  }

  function renderInvestmentSection(){
    const recordsLoaded = refreshInvestmentContributions();
    const investment = getInvestmentFinancials();
    document.getElementById("pfAportesHoy").textContent = recordsLoaded ? investmentMoney(investment.today) : "—";
    document.getElementById("pfAportesMes").textContent = recordsLoaded ? investmentMoney(investment.month) : "—";
    const active = investmentContributions.filter(item =>
      item && !item.anulado && Number.isSafeInteger(Number(item.monto)) && Number(item.monto) > 0);
    const total = active.reduce((sum, item) => sum + Number(item.monto), 0);
    document.getElementById("investmentTotal").textContent = investmentMoney(total);

    const partnerTotals = new Map();
    active.forEach(item => {
      const partner = String(item.socioNombre || "Socio sin nombre");
      const partnerId = String(item.socioId || partner.trim().toLocaleLowerCase("es-CR"));
      const current = partnerTotals.get(partnerId) || { name: partner, total: 0 };
      current.total += Number(item.monto);
      partnerTotals.set(partnerId, current);
    });
    const partnersBody = document.querySelector("#investmentPartners tbody");
    partnersBody.replaceChildren();
    const partnerEntries = Array.from(partnerTotals.values()).sort((a, b) => b.total - a.total);
    partnerEntries.forEach(({ name, total: amount }) => {
      const row = document.createElement("tr");
      [name, investmentMoney(amount), (total ? amount / total * 100 : 0).toFixed(1) + "%"]
        .forEach((value, index) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          if(index > 0) cell.className = "num";
          row.appendChild(cell);
        });
      partnersBody.appendChild(row);
    });
    const emptyPartners = document.getElementById("emptyInvestmentPartners");
    emptyPartners.textContent = recordsLoaded ? "Todavía no hay aportes vigentes." : investmentLoadError.message;
    emptyPartners.style.display = partnerEntries.length ? "none" : "block";

    const historyBody = document.querySelector("#investmentHistory tbody");
    historyBody.replaceChildren();
    const history = [...investmentContributions].sort((a, b) => Number(b.fecha) - Number(a.fecha));
    history.forEach(item => {
      const row = document.createElement("tr");
      if(item.anulado) row.classList.add("investment-history__row--annulled");
      const values = [
        localDateKey(item.fecha)
          ? new Date(Number(item.fecha)).toLocaleDateString("es-CR")
          : "Fecha no válida",
        String(item.socioNombre || "Socio sin nombre"),
        investmentMoney(item.monto),
        String(item.descripcion || "")
      ];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if(index === 2) cell.className = "num money";
        if(index === 3) cell.className = "investment-history__description";
        row.appendChild(cell);
      });
      const actions = document.createElement("td");
      actions.className = "investment-history__actions";
      if(!item.anulado){
        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.textContent = "Editar descripción";
        editButton.addEventListener("click", () => {
          editingInvestmentId = item.id;
          editInvestmentForm.reset();
          document.getElementById("editInvestmentDescription").value = item.descripcion || "";
          editInvestmentOverlay.hidden = false;
          document.getElementById("editInvestmentDescription").focus();
        });
        actions.appendChild(editButton);

        const annulButton = document.createElement("button");
        annulButton.type = "button";
        annulButton.className = "investment-annul";
        annulButton.textContent = "Anular";
        annulButton.addEventListener("click", async () => {
          if(!window.confirm("¿Anular este aporte? Se conservará en el historial, pero dejará de sumar en los totales.")) return;
          try{
            await annulInvestmentContribution(item.id);
            toast("Aporte anulado y sincronizado con Firebase.");
          }catch(err){
            toast("No se pudo anular el aporte. " + err.message);
          }
        });
        actions.appendChild(annulButton);
      }else{
        actions.textContent = "Anulado";
      }
      row.appendChild(actions);
      historyBody.appendChild(row);
    });
    const emptyHistory = document.getElementById("emptyInvestmentHistory");
    emptyHistory.textContent = recordsLoaded ? "Todavía no hay aportes registrados." : investmentLoadError.message;
    emptyHistory.style.display = history.length ? "none" : "block";
  }

  const investmentOverlay = document.getElementById("investmentOverlay");
  const investmentForm = document.getElementById("investmentForm");
  const editInvestmentOverlay = document.getElementById("editInvestmentOverlay");
  const editInvestmentForm = document.getElementById("editInvestmentForm");
  let editingInvestmentId = null;
  const investmentSyncMessages = {
    connecting: "Conectando los aportes con Firestore…",
    syncing: "Guardando en Firestore los aportes locales existentes…",
    loaded: "Aportes sincronizados con Firestore.",
    "local-only": "Firestore no está listo. Los aportes se conservan localmente y aún no están disponibles en otros dispositivos.",
    error: "No se pudo sincronizar Firestore. Los aportes locales se conservan."
  };
  window.addEventListener("vv:investment-status", event => {
    const status = event.detail || {};
    const container = document.getElementById("investmentSyncStatus");
    const message = investmentSyncMessages[status.status] || "Estado de sincronización desconocido.";
    document.getElementById("investmentSyncText").textContent = status.error
      ? message + " " + (status.error.message || String(status.error))
      : message;
    container.dataset.state = status.status || "error";
    document.getElementById("retryInvestmentSync").hidden = !["error", "local-only"].includes(status.status);
  });
  document.getElementById("retryInvestmentSync").addEventListener("click", async event => {
    event.currentTarget.disabled = true;
    try{
      await window.VV.retryInvestmentSync();
    }catch(err){
      console.error("No se pudo reintentar la sincronización de aportes:", err);
      toast("No se pudo reintentar la sincronización. " + err.message);
    }finally{
      event.currentTarget.disabled = false;
    }
  });
  document.getElementById("btnNewInvestment").addEventListener("click", () => {
    investmentForm.reset();
    document.getElementById("investmentPartner").value = window.VV.AUTH.currentUser();
    document.getElementById("investmentDate").value = localDateInputValue(new Date());
    investmentOverlay.hidden = false;
    document.getElementById("investmentPartner").focus();
  });
  document.getElementById("btnCancelInvestment").addEventListener("click", () => {
    investmentOverlay.hidden = true;
  });
  investmentOverlay.addEventListener("click", event => {
    if(event.target === investmentOverlay) investmentOverlay.hidden = true;
  });
  investmentForm.addEventListener("submit", async event => {
    event.preventDefault();
    const amount = Number(document.getElementById("investmentAmount").value);
    const dateValue = document.getElementById("investmentDate").value;
    if(!Number.isSafeInteger(amount) || amount <= 0){
      toast("El monto debe ser un entero mayor que cero.");
      return;
    }
    if(!dateValue || !Number.isFinite(investmentDateTimestamp(dateValue))){
      toast("Selecciona una fecha válida para el aporte.");
      return;
    }
    const saveButton = document.getElementById("btnSaveInvestment");
    saveButton.disabled = true;
    try{
      await registerInvestmentContribution({
        socioNombre: document.getElementById("investmentPartner").value,
        monto: amount,
        fecha: investmentDateTimestamp(dateValue),
        descripcion: document.getElementById("investmentDescription").value
      });
      investmentOverlay.hidden = true;
      investmentForm.reset();
      toast("Aporte registrado y sincronizado con Firebase.");
    }catch(err){
      toast("No se pudo registrar el aporte. " + err.message);
      if(err.localSaved){
        investmentOverlay.hidden = true;
        investmentForm.reset();
      }
    }finally{
      saveButton.disabled = false;
    }
  });
  document.getElementById("btnCancelEditInvestment").addEventListener("click", () => {
    editInvestmentOverlay.hidden = true;
    editingInvestmentId = null;
  });
  editInvestmentOverlay.addEventListener("click", event => {
    if(event.target === editInvestmentOverlay){
      editInvestmentOverlay.hidden = true;
      editingInvestmentId = null;
    }
  });
  editInvestmentForm.addEventListener("submit", async event => {
    event.preventDefault();
    const description = document.getElementById("editInvestmentDescription").value;
    if(description.length > 500){
      toast("La descripción no puede superar 500 caracteres.");
      return;
    }
    const saveButton = document.getElementById("btnSaveEditInvestment");
    saveButton.disabled = true;
    try{
      await editInvestmentContributionDescription(editingInvestmentId, description);
      editInvestmentOverlay.hidden = true;
      editingInvestmentId = null;
      toast("Descripción actualizada y sincronizada con Firebase.");
    }catch(err){
      toast("No se pudo actualizar la descripción. " + err.message);
      if(err.localSaved){
        editInvestmentOverlay.hidden = true;
        editingInvestmentId = null;
      }
    }finally{
      saveButton.disabled = false;
    }
  });

  /* ---------- Ventas, pagos y ganancia neta (hoy y mes) ---------- */
  function getFinancials(){
    const salesDay = getTodaySales();
    const salesMonth = getMonthSales();
    const ventasHoy = sumTotal(salesDay);
    const ventasMes = sumTotal(salesMonth);
    const gastosHoy = sumTotal(getTodayExpenses());
    const gastosMes = sumTotal(getMonthExpenses());

    return {
      ventasHoy, gastosHoy, gananciaHoy: ventasHoy - gastosHoy,
      ventasMes, gastosMes, gananciaMes: ventasMes - gastosMes,
      pagosHoy: getSalesPaymentTotals(salesDay),
      pagosMes: getSalesPaymentTotals(salesMonth)
    };
  }

  function getCashClosuresForCurrentMonth(){
    const currentMonth = monthKey(getOpenDay().businessDate);
    const savedByShift = new Map(cashCloseEntries.map(entry => [entry.shiftId, entry]));
    const closures = loadClosures()
      .filter(closure => {
        const closedAt = Number(closure.closedAt) || 0;
        const closedDate = closedAt > 0 ? localDateKey(closedAt) : "";
        const reportMonth = closedDate ? monthKey(closedDate) : monthKey(closure.businessDate || "");
        return reportMonth === currentMonth;
      })
      .map(closure => {
        if(closure.cashClose && closure.cashClose.amounts) return closure;
        const saved = savedByShift.get(closure.dayId);
        return saved ? {
          ...closure,
          cashClose: {
            amounts: saved.amounts,
            savedAt: saved.savedAt,
            recordedBy: saved.recordedBy
          }
        } : closure;
      });
    const openDay = getOpenDay();
    const savedOpenDay = savedByShift.get(openDay.id);
    if(savedOpenDay && openDay.businessDate && monthKey(openDay.businessDate) === currentMonth
      && !closures.some(closure => closure.dayId === openDay.id)){
      closures.push({
        dayId: openDay.id,
        businessDate: openDay.businessDate,
        openedAt: openDay.openedAt,
        closedAt: 0,
        isOpen: true,
        cashClose: {
          amounts: savedOpenDay.amounts,
          savedAt: savedOpenDay.savedAt,
          recordedBy: savedOpenDay.recordedBy
        }
      });
    }
    return closures.sort((a, b) => {
      const timeA = a.isOpen ? Number.MAX_SAFE_INTEGER : Number(a.closedAt) || 0;
      const timeB = b.isOpen ? Number.MAX_SAFE_INTEGER : Number(b.closedAt) || 0;
      return timeA - timeB;
    });
  }

  function displayCashCloseDate(closure){
    if(closure.isOpen) return "Turno abierto";
    const closeTime = Number(closure.closedAt);
    return Number.isFinite(closeTime) && closeTime > 0
      ? new Date(closeTime).toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short" })
      : "—";
  }

  function displayBusinessDate(value){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return "—";
    const date = new Date(value + "T12:00:00");
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString("es-CR") : "—";
  }

  function startCashCloseSubscription(){
    if(!window.VV.isCloudReady() || unsubscribeCashClose) return;
    try{
      unsubscribeCashClose = window.VV.subscribeCashCloseEntries(entries => {
        cashCloseEntries = entries;
      }, error => {
        console.error("No se pudieron sincronizar las cajas de cierre:", error);
        if(unsubscribeCashClose){
          unsubscribeCashClose();
          unsubscribeCashClose = null;
        }
      });
    }catch(error){
      console.error("No se pudo iniciar la sincronización de cajas de cierre:", error);
    }
  }

  function disposeCashCloseSubscription(){
    if(unsubscribeCashClose){
      unsubscribeCashClose();
      unsubscribeCashClose = null;
    }
  }

  function getReportContext(){
    const now = new Date();
    const openDay = getOpenDay();
    const businessDate = new Date(openDay.businessDate + "T00:00:00");
    const hour = now.getHours();
    const monthName = businessDate.toLocaleDateString("es-CR", { month: "long", year: "numeric" });
    return {
      date: businessDate.toLocaleDateString("es-CR", { day: "2-digit", month: "2-digit", year: "numeric" }),
      monthLabel: monthName.charAt(0).toUpperCase() + monthName.slice(1),
      time: now.toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      shift: hour >= 5 && hour < 12 ? "Mañana" : hour >= 12 && hour < 18 ? "Tarde" : "Noche",
      cashier: window.VV.AUTH.currentUser()
    };
  }

  function paintProfit(f){
    const investment = getInvestmentFinancials();
    document.getElementById("pfVentasHoy").textContent = CRC(f.ventasHoy);
    document.getElementById("pfPagosEfectivoHoy").textContent = CRC(f.pagosHoy.cash);
    document.getElementById("pfPagosTarjetaHoy").textContent = CRC(f.pagosHoy.card);
    document.getElementById("pfPagosSinpeHoy").textContent = CRC(f.pagosHoy.sinpe);
    document.getElementById("pfGastosHoy").textContent = CRC(f.gastosHoy);
    const netHoyEl = document.getElementById("pfGananciaHoy");
    netHoyEl.textContent = CRC(f.gananciaHoy);
    netHoyEl.closest(".profit-row").classList.toggle("profit-row--negative", f.gananciaHoy < 0);

    document.getElementById("pfVentasMes").textContent = CRC(f.ventasMes);
    document.getElementById("pfPagosEfectivoMes").textContent = CRC(f.pagosMes.cash);
    document.getElementById("pfPagosTarjetaMes").textContent = CRC(f.pagosMes.card);
    document.getElementById("pfPagosSinpeMes").textContent = CRC(f.pagosMes.sinpe);
    document.getElementById("pfGastosMes").textContent = CRC(f.gastosMes);
    const netMesEl = document.getElementById("pfGananciaMes");
    netMesEl.textContent = CRC(f.gananciaMes);
    netMesEl.closest(".profit-row").classList.toggle("profit-row--negative", f.gananciaMes < 0);

    document.getElementById("pfAportesHoy").textContent = investmentLoadError ? "—" : investmentMoney(investment.today);
    document.getElementById("pfAportesMes").textContent = investmentLoadError ? "—" : investmentMoney(investment.month);
    const totalToday = f.gananciaHoy + investment.today;
    const totalMonth = f.gananciaMes + investment.month;
    const totalTodayEl = document.getElementById("pfTotalInversionHoy");
    const totalMonthEl = document.getElementById("pfTotalInversionMes");
    totalTodayEl.textContent = investmentLoadError ? "—" : investmentMoney(totalToday);
    totalMonthEl.textContent = investmentLoadError ? "—" : investmentMoney(totalMonth);
    totalTodayEl.closest(".profit-row").classList.toggle("profit-row--negative", totalToday < 0);
    totalMonthEl.closest(".profit-row").classList.toggle("profit-row--negative", totalMonth < 0);
  }

  /* ---------- Render ---------- */
  function renderAll(){
    startCashCloseSubscription();
    renderInvestmentSection();
    if(!window.VV.hasCloudSnapshot()){
      document.getElementById("openDayInfo").textContent = "Esperando datos de Firestore; las cifras aún no están disponibles.";
      ["statVentasHoy", "statPlatosHoy", "statTotalMes", "pfVentasHoy",
        "pfPagosEfectivoHoy", "pfPagosTarjetaHoy", "pfPagosSinpeHoy", "pfGastosHoy",
        "pfGananciaHoy", "pfTotalInversionHoy", "pfVentasMes", "pfGastosMes", "pfGananciaMes",
        "pfPagosEfectivoMes", "pfPagosTarjetaMes", "pfPagosSinpeMes",
        "pfTotalInversionMes"].forEach(id => {
        document.getElementById(id).textContent = "—";
      });
      document.querySelector("#tableDay tbody").innerHTML = "";
      document.querySelector("#tableMonth tbody").innerHTML = "";
      document.getElementById("emptyDay").textContent = "No se recibieron datos de Firestore.";
      document.getElementById("emptyMonth").textContent = "No se recibieron datos de Firestore.";
      document.getElementById("emptyDay").style.display = "block";
      document.getElementById("emptyMonth").style.display = "block";
      renderMonthHistory();
      renderSalesHistory();
      return;
    }
    day = loadDay();
    const openDay = getOpenDay();
    document.getElementById("openDayInfo").textContent = "Turno abierto desde " + new Date(openDay.openedAt).toLocaleString("es-CR");
    const todaySales = getTodaySales();
    const ventasHoy = todaySales.reduce((s,i) => s + i.total, 0);
    const platosHoy = todaySales.reduce((s,i) => s + i.qty, 0);
    const monthRows = getMonthRows(day);
    const totalMes = monthRows.reduce((s,r) => s + r.total, 0);

    document.getElementById("statVentasHoy").textContent = CRC(ventasHoy);
    document.getElementById("statPlatosHoy").textContent = platosHoy;
    document.getElementById("statTotalMes").textContent = CRC(totalMes);

    paintProfit(getFinancials());

    const dayBody = document.querySelector("#tableDay tbody");
    dayBody.innerHTML = "";
    document.getElementById("emptyDay").style.display = todaySales.length ? "none" : "block";
    [...todaySales].reverse().forEach(it => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${escapeHtml(it.time)}</td><td>${escapeHtml(it.product)}</td><td class="num">${it.qty}</td><td class="num money">${CRC(it.total)}</td>`;
      dayBody.appendChild(tr);
    });

    renderMonthHistory();
    renderSalesHistory();
  }

  /* =========================================================
     Exportar PDF
     Nota: las fuentes estándar de PDF no incluyen el símbolo ₡,
     por eso en el PDF los montos se muestran como "CRC 12,500".
     ========================================================= */
  const pdfMoney = n => {
    const v = Math.round(Number(n) || 0);
    const digits = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (v < 0 ? "-" : "") + "CRC " + digits;
  };

  function getSelectedMonthSalesReport(){
    const month = salesMonthFilter.value || monthKey(getOpenDay().businessDate);
    const sales = getSalesForMonth(month).sort((a, b) =>
      String(a.businessDate || a.date || "").localeCompare(String(b.businessDate || b.date || ""))
      || String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
      || (Number(a.ts) || 0) - (Number(b.ts) || 0)
    );
    const total = sumTotal(sales);
    return {
      month,
      monthLabel: getSalesMonthLabel(month),
      sales,
      productRows: getSalesProductSummary(sales),
      invoices: groupSalesByInvoice(sales),
      shifts: getSalesShiftGroups(sales),
      total,
      totalUnits: sales.reduce((sum, sale) => sum + (Number(sale.qty) || 0), 0),
      payments: getSalesPaymentTotals(sales)
    };
  }

  function getSalesShiftGroups(sales){
    const closures = new Map(loadClosures()
      .filter(closure => closure && closure.dayId)
      .map(closure => [closure.dayId, closure]));
    const openDay = getOpenDay();
    const shifts = new Map();
    sales.forEach(sale => {
      const businessDate = sale.businessDate || sale.date || "";
      const shiftId = sale.dayId || (businessDate ? "legacy-" + businessDate : "legacy-unknown");
      const closure = closures.get(shiftId);
      const open = openDay.id === shiftId ? openDay : null;
      const saleTimestamp = Number(sale.ts) || Date.parse(sale.createdAt) || 0;
      const shift = shifts.get(shiftId) || {
        id: shiftId,
        businessDate: (closure && closure.businessDate) || (open && open.businessDate) || businessDate,
        openedAt: Number((closure && closure.openedAt) || (open && open.openedAt) || sale.openedAt) || 0,
        closedAt: Number((closure && closure.closedAt) || 0),
        firstSaleAt: saleTimestamp,
        sales: []
      };
      if(saleTimestamp && (!shift.firstSaleAt || saleTimestamp < shift.firstSaleAt)){
        shift.firstSaleAt = saleTimestamp;
      }
      shift.sales.push(sale);
      shifts.set(shiftId, shift);
    });

    const ordered = Array.from(shifts.values()).sort((a, b) =>
      String(a.businessDate).localeCompare(String(b.businessDate))
      || (a.openedAt || a.firstSaleAt) - (b.openedAt || b.firstSaleAt)
      || a.id.localeCompare(b.id)
    );
    const turnNumbers = new Map();
    return ordered.map(shift => {
      const turnNumber = (turnNumbers.get(shift.businessDate) || 0) + 1;
      turnNumbers.set(shift.businessDate, turnNumber);
      return {
        ...shift,
        label: "Turno " + turnNumber,
        invoices: groupSalesByInvoice(shift.sales),
        total: sumTotal(shift.sales),
        totalUnits: shift.sales.reduce((sum, sale) => sum + (Number(sale.qty) || 0), 0),
        payments: getSalesPaymentTotals(shift.sales)
      };
    });
  }

  function salesShiftTime(value){
    const timestamp = Number(value);
    return Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp).toLocaleTimeString("es-CR", {
        hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      })
      : "—";
  }

  function salesShiftCloseDate(value){
    const timestamp = Number(value);
    return Number.isFinite(timestamp) && timestamp > 0
      ? displayBusinessDate(localDateKey(timestamp))
      : "—";
  }

  document.getElementById("btnMonthPdf").addEventListener("click", () => {
    try{
      if(!window.VV.hasCloudSnapshot()){
        toast("Espera a que se sincronicen las ventas antes de descargar el informe.");
        return;
      }
      if(!window.jspdf || !window.jspdf.jsPDF){
        toast("No se pudo cargar la librería de PDF. Revisa tu conexión a internet.");
        return;
      }
      const doc = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
      if(typeof doc.autoTable !== "function"){
        toast("No se pudo cargar el módulo de tablas del PDF. Revisa tu conexión a internet.");
        return;
      }
      const report = getSelectedMonthSalesReport();
      const left = 14;
      const right = doc.internal.pageSize.getWidth() - left;

      doc.setTextColor(22, 35, 52);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(19);
      doc.text("Volcano Vibes · Informe mensual de ventas", left, 18);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(12);
      doc.text(report.monthLabel, left, 26);
      doc.autoTable({
        startY: 32,
        margin: { left, right: left },
        head: [["Resumen", "Valor"]],
        body: [
          ["Facturas", String(report.invoices.length)],
          ["Líneas de venta", String(report.sales.length)],
          ["Unidades vendidas", String(report.totalUnits)],
          ["Efectivo", pdfMoney(report.payments.cash)],
          ["Tarjeta", pdfMoney(report.payments.card)],
          ["SINPE", pdfMoney(report.payments.sinpe)],
          ["Sin método", pdfMoney(report.payments.unclassified)],
          ["Total vendido", pdfMoney(report.total)]
        ],
        theme: "grid",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.2 },
        headStyles: { fillColor: [22, 35, 52], textColor: [255, 255, 255] },
        columnStyles: { 1: { halign: "right", cellWidth: 42 } }
      });

      const shiftSummaryBody = report.shifts.length
        ? report.shifts.map(shift => [
          displayBusinessDate(shift.businessDate),
          shift.label,
          salesShiftCloseDate(shift.closedAt),
          salesShiftTime(shift.openedAt),
          salesShiftTime(shift.closedAt),
          String(shift.invoices.length),
          pdfMoney(shift.payments.cash),
          pdfMoney(shift.payments.card),
          pdfMoney(shift.payments.sinpe),
          pdfMoney(shift.payments.unclassified),
          pdfMoney(shift.total)
        ])
        : [[{ content: "No hay ventas registradas durante este mes.", colSpan: 11, styles: { halign: "center" } }]];
      doc.autoTable({
        startY: doc.lastAutoTable.finalY + 8,
        margin: { left, right: left },
        head: [["Fecha del turno", "Turno", "Fecha de cierre", "Apertura", "Cierre", "Facturas", "Efectivo", "Tarjeta", "SINPE", "Sin método", "Total turno"]],
        body: shiftSummaryBody,
        foot: [["", "", "", "", "", "", "", "", "", "TOTAL DEL MES", pdfMoney(report.total)]],
        showFoot: "lastPage",
        theme: "grid",
        styles: { font: "helvetica", fontSize: 7, cellPadding: 1.7 },
        headStyles: { fillColor: [182, 56, 53], textColor: [255, 255, 255] },
        footStyles: { fillColor: [22, 35, 52], textColor: [255, 255, 255], fontStyle: "bold" },
        columnStyles: {
          0: { cellWidth: 23 }, 1: { cellWidth: 15 }, 2: { cellWidth: 23 },
          3: { cellWidth: 14 }, 4: { cellWidth: 14 }, 5: { halign: "center", cellWidth: 14 },
          6: { halign: "right", cellWidth: 27 }, 7: { halign: "right", cellWidth: 27 },
          8: { halign: "right", cellWidth: 23 }, 9: { halign: "right", cellWidth: 25 },
          10: { halign: "right", cellWidth: 27 }
        }
      });

      doc.addPage();
      let sectionY = 18;
      report.shifts.forEach(shift => {
        if(sectionY > doc.internal.pageSize.getHeight() - 52){
          doc.addPage();
          sectionY = 18;
        }
        doc.setTextColor(22, 35, 52);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.text(`${displayBusinessDate(shift.businessDate)} · ${shift.label}`, left, sectionY);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.text(
          `Abrió: ${salesShiftTime(shift.openedAt)} · Cerró: ${salesShiftCloseDate(shift.closedAt)} ${salesShiftTime(shift.closedAt)}`,
          left, sectionY + 6
        );
        doc.text(`Facturas: ${shift.invoices.length} · Total vendido: ${pdfMoney(shift.total)}`, left, sectionY + 11);
        doc.autoTable({
          startY: sectionY + 15,
          margin: { left, right: left },
          head: [["Hora", "Factura", "Producto", "Cant.", "Método de pago", "Total"]],
          body: shift.sales.map(sale => [
            sale.time || "—",
            sale.invoiceNumber || sale.operationId || "—",
            sale.product || sale.name || "—",
            String(Number(sale.qty) || 0),
            paymentLabel(sale),
            pdfMoney(sale.total)
          ]),
          foot: [["", "", "", String(shift.totalUnits), "TOTAL DEL TURNO", pdfMoney(shift.total)]],
          showFoot: "lastPage",
          theme: "striped",
          styles: { font: "helvetica", fontSize: 8, cellPadding: 2 },
          headStyles: { fillColor: [182, 56, 53], textColor: [255, 255, 255] },
          footStyles: { fillColor: [22, 35, 52], textColor: [255, 255, 255], fontStyle: "bold" },
          columnStyles: {
            0: { cellWidth: 20 }, 1: { cellWidth: 28 }, 2: { cellWidth: 75 },
            3: { halign: "center", cellWidth: 17 }, 4: { cellWidth: 55 },
            5: { halign: "right", cellWidth: 38 }
          }
        });
        sectionY = doc.lastAutoTable.finalY + 10;
      });

      doc.addPage();
      doc.setTextColor(22, 35, 52);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text("Consolidado por producto · " + report.monthLabel, left, 20);
      const productBody = report.productRows.length
        ? report.productRows.map(row => [row.product, String(row.qty), pdfMoney(row.total)])
        : [[{ content: "No hay productos vendidos durante este mes.", colSpan: 3, styles: { halign: "center" } }]];
      doc.autoTable({
        startY: 27,
        margin: { left, right: left },
        head: [["Producto", "Cantidad", "Total vendido"]],
        body: productBody,
        foot: [["TOTAL DEL MES", String(report.totalUnits), pdfMoney(report.total)]],
        showFoot: "lastPage",
        theme: "striped",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.6 },
        headStyles: { fillColor: [182, 56, 53], textColor: [255, 255, 255] },
        footStyles: { fillColor: [22, 35, 52], textColor: [255, 255, 255], fontStyle: "bold" },
        columnStyles: { 1: { halign: "center", cellWidth: 32 }, 2: { halign: "right", cellWidth: 42 } }
      });
      const pages = doc.internal.getNumberOfPages();
      for(let page = 1; page <= pages; page++){
        doc.setPage(page);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(120, 120, 120);
        doc.text(`Volcano Vibes · ${report.monthLabel} · Página ${page} de ${pages}`,
          doc.internal.pageSize.getWidth() / 2, doc.internal.pageSize.getHeight() - 7, { align: "center" });
      }
      doc.save(`volcano-vibes-ventas-${report.month}.pdf`);
    }catch(error){
      console.error("Error al generar el PDF mensual:", error);
      toast("No se pudo generar el PDF mensual: " + (error && error.message ? error.message : "error desconocido"));
    }
  });

  document.getElementById("btnMonthXlsx").addEventListener("click", () => {
    try{
      if(!window.VV.hasCloudSnapshot()){
        toast("Espera a que se sincronicen las ventas antes de descargar el informe.");
        return;
      }
      if(typeof XLSX === "undefined"){
        toast("No se pudo cargar la librería de Excel. Revisa tu conexión a internet.");
        return;
      }
      const report = getSelectedMonthSalesReport();
      const moneyFormat = '"₡"#,##0;[Red]-"₡"#,##0';
      const headerStyle = {
        font: { bold: true, color: { rgb: "FFFFFF" } },
        fill: { patternType: "solid", fgColor: { rgb: "B63835" } },
        alignment: { vertical: "center" }
      };
      const totalStyle = {
        font: { bold: true, color: { rgb: "FFFFFF" } },
        fill: { patternType: "solid", fgColor: { rgb: "162334" } }
      };
      const applyHeader = (worksheet, columns) => {
        columns.forEach((_, column) => {
          const cell = worksheet[XLSX.utils.encode_cell({ r: 0, c: column })];
          if(cell) cell.s = headerStyle;
        });
      };

      const summaryRows = [
        ["Concepto", "Valor"],
        ["Mes", report.monthLabel],
        ["Facturas", report.invoices.length],
        ["Líneas de venta", report.sales.length],
        ["Unidades vendidas", report.totalUnits],
        ["Efectivo", report.payments.cash],
        ["Tarjeta", report.payments.card],
        ["SINPE", report.payments.sinpe],
        ["Sin método", report.payments.unclassified],
        ["Total vendido", report.total]
      ];
      const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
      summarySheet["!cols"] = [{ wch: 26 }, { wch: 24 }];
      applyHeader(summarySheet, summaryRows[0]);
      [6, 7, 8, 9, 10].forEach(row => {
        const cell = summarySheet["B" + (row + 1)];
        if(cell) cell.z = moneyFormat;
      });
      summarySheet["B10"].s = totalStyle;
      summarySheet["A10"].s = totalStyle;

      const productRows = [
        ["Producto", "Cantidad", "Total vendido"],
        ...report.productRows.map(row => [row.product, row.qty, row.total]),
        ["TOTAL DEL MES", report.totalUnits, report.total]
      ];
      const productSheet = XLSX.utils.aoa_to_sheet(productRows);
      productSheet["!cols"] = [{ wch: 42 }, { wch: 14 }, { wch: 20 }];
      applyHeader(productSheet, productRows[0]);
      const productTotalRow = productRows.length;
      productSheet["B" + productTotalRow].s = totalStyle;
      productSheet["C" + productTotalRow].s = totalStyle;
      productSheet["C" + productTotalRow].z = moneyFormat;
      productSheet["A" + productTotalRow].s = totalStyle;

      const shiftRows = [
        ["Fecha del turno", "Turno", "Fecha de cierre", "Apertura", "Cierre", "Facturas", "Líneas", "Unidades", "Efectivo", "Tarjeta", "SINPE", "Sin método", "Total del turno"],
        ...report.shifts.map(shift => [
          shift.businessDate,
          shift.label,
          salesShiftCloseDate(shift.closedAt),
          salesShiftTime(shift.openedAt),
          salesShiftTime(shift.closedAt),
          shift.invoices.length,
          shift.sales.length,
          shift.totalUnits,
          shift.payments.cash,
          shift.payments.card,
          shift.payments.sinpe,
          shift.payments.unclassified,
          shift.total
        ]),
        ["TOTAL DEL MES", "", "", "", "", report.invoices.length, report.sales.length, report.totalUnits,
          report.payments.cash, report.payments.card, report.payments.sinpe,
          report.payments.unclassified, report.total]
      ];
      const shiftSheet = XLSX.utils.aoa_to_sheet(shiftRows);
      shiftSheet["!cols"] = [
        { wch: 16 }, { wch: 12 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
        { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 },
        { wch: 18 }
      ];
      applyHeader(shiftSheet, shiftRows[0]);
      const shiftTotalRow = shiftRows.length;
      for(let column = 0; column < shiftRows[0].length; column++){
        const cell = shiftSheet[XLSX.utils.encode_cell({ r: shiftTotalRow - 1, c: column })];
        if(cell) cell.s = totalStyle;
      }
      for(let row = 1; row < shiftTotalRow; row++){
        for(let column = 8; column <= 12; column++){
          const cell = shiftSheet[XLSX.utils.encode_cell({ r: row, c: column })];
          if(cell) cell.z = moneyFormat;
        }
      }
      shiftSheet["!autofilter"] = { ref: "A1:M" + (shiftRows.length - 1) };

      const detailRows = [
        ["Fecha de venta", "Turno", "Fecha de cierre", "Hora", "Factura", "Producto", "Cantidad", "Método de pago", "Total"],
        ...report.shifts.flatMap(shift => shift.sales.map(sale => [
          sale.businessDate || sale.date || "",
          shift.label,
          salesShiftCloseDate(shift.closedAt),
          sale.time || "",
          sale.invoiceNumber || sale.operationId || "",
          sale.product || sale.name || "",
          Number(sale.qty) || 0,
          paymentLabel(sale),
          Number(sale.total) || 0
        ])),
        ["", "", "", "", "", "", "", "TOTAL DEL MES", report.total]
      ];
      const detailSheet = XLSX.utils.aoa_to_sheet(detailRows);
      detailSheet["!cols"] = [{ wch: 15 }, { wch: 12 }, { wch: 15 }, { wch: 10 }, { wch: 20 }, { wch: 42 }, { wch: 12 }, { wch: 28 }, { wch: 18 }];
      applyHeader(detailSheet, detailRows[0]);
      const detailTotalRow = detailRows.length;
      detailSheet["H" + detailTotalRow].s = totalStyle;
      detailSheet["I" + detailTotalRow].s = totalStyle;
      detailSheet["I" + detailTotalRow].z = moneyFormat;
      detailSheet["!autofilter"] = { ref: "A1:I" + (detailRows.length - 1) };

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, summarySheet, "Resumen mensual");
      XLSX.utils.book_append_sheet(workbook, shiftSheet, "Resumen por turno");
      XLSX.utils.book_append_sheet(workbook, productSheet, "Consolidado");
      XLSX.utils.book_append_sheet(workbook, detailSheet, "Detalle de ventas");
      XLSX.writeFile(workbook, `volcano-vibes-ventas-${report.month}.xlsx`);
    }catch(error){
      console.error("Error al generar el Excel mensual:", error);
      toast("No se pudo generar el Excel mensual: " + (error && error.message ? error.message : "error desconocido"));
    }
  });

  document.getElementById("btnPdf").addEventListener("click", () => {
    try{
      if(!refreshInvestmentContributions()){
        toast("No se pudieron leer los aportes de inversión; no se generó el PDF.");
        return;
      }
      if(!window.jspdf || !window.jspdf.jsPDF){
        toast("No se pudo cargar la librería de PDF. Revisa tu conexión a internet.");
        return;
      }
      const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
      if(typeof doc.autoTable !== "function"){
        toast("No se pudo cargar el módulo de tablas del PDF. Revisa tu conexión a internet.");
        return;
      }

      const f = getFinancials();
      const investment = getInvestmentFinancials();
      const includeInvestmentDetails = document.getElementById("pdfIncludeInvestmentDetails").checked;
      const report = getReportContext();
      const salesToday = [...getTodaySales()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
      const salesMonth = getMonthSales().sort((a, b) => {
        const dateOrder = String(a.businessDate || "").localeCompare(String(b.businessDate || ""));
        return dateOrder || String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
          || (Number(a.ts) || 0) - (Number(b.ts) || 0);
      });
      const monthRows = getMonthRows(loadDay());
      const expensesToday = getTodayExpenses();
      const expensesMonth = getMonthExpenses();
      const expensesTodayTotal = sumTotal(expensesToday);
      const expensesMonthTotal = sumTotal(expensesMonth);

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const left = 18;
      const right = pageWidth - 18;
      const DARK = [22, 35, 52];
      const RED = [182, 56, 53];
      const GREEN = [35, 118, 83];

      /* --- Encabezado --- */
      doc.setTextColor(15, 20, 24);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(22);
      doc.text("Volcano Vibes", left, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 90);
      doc.text("Comidas Rápidas · Reporte de ventas y ganancias", left, 27);

      doc.setFontSize(9);
      doc.setTextColor(60, 60, 60);
      doc.text(`Fecha: ${report.date}`, right, 13, { align: "right" });
      doc.text(`Hora: ${report.time} (Costa Rica)`, right, 18, { align: "right" });
      doc.text(`Turno: ${report.shift}`, right, 23, { align: "right" });
      doc.text(`Cajero: ${report.cashier}`, right, 28, { align: "right" });

      doc.setDrawColor(RED[0], RED[1], RED[2]);
      doc.setLineWidth(0.8);
      doc.line(left, 33, right, 33);
      doc.setLineWidth(0.2);

      /* --- Resumen financiero (día y mes) --- */
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.setTextColor(DARK[0], DARK[1], DARK[2]);
      doc.text("Resumen financiero", left, 43);

      const kinds = [];
      const body = [];
      const addLine = (kind, label, dayValue, monthValue) => {
        kinds.push({ kind, dayValue, monthValue });
        body.push([label, pdfMoney(dayValue), pdfMoney(monthValue)]);
      };
      addLine("sales", "Ventas totales", f.ventasHoy, f.ventasMes);
      addLine("cash", "Pagos en efectivo", f.pagosHoy.cash, f.pagosMes.cash);
      addLine("card", "Pagos con tarjeta", f.pagosHoy.card, f.pagosMes.card);
      addLine("sinpe", "Pagos por SINPE", f.pagosHoy.sinpe, f.pagosMes.sinpe);
      if(f.pagosHoy.unclassified > 0 || f.pagosMes.unclassified > 0){
        addLine("warn", "Ventas sin método de pago registrado", f.pagosHoy.unclassified, f.pagosMes.unclassified);
      }
      addLine("expense", "(-) Gastos registrados", f.gastosHoy, f.gastosMes);
      addLine("net", "(=) Ganancia neta (Ventas - Gastos)", f.gananciaHoy, f.gananciaMes);
      addLine("investment", "(+) Aportes de inversión", investment.today, investment.month);
      addLine("investment-total", "(=) Total con inversión",
        f.gananciaHoy + investment.today, f.gananciaMes + investment.month);

      doc.autoTable({
        startY: 47,
        margin: { left, right: left },
        head: [["Concepto", `Hoy · ${report.date}`, `Mes · ${report.monthLabel}`]],
        body,
        theme: "grid",
        styles: { font: "helvetica", fontSize: 10, cellPadding: 3.4, lineColor: [210, 215, 222], lineWidth: 0.2, textColor: [30, 38, 50] },
        headStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
        columnStyles: { 1: { halign: "right", cellWidth: 48 }, 2: { halign: "right", cellWidth: 48 } },
        didParseCell: data => {
          if(data.section === "head" && data.column.index > 0){ data.cell.styles.halign = "right"; }
          if(data.section !== "body") return;
          const info = kinds[data.row.index];
          if(!info) return;
          if(info.kind === "cash"){ data.cell.styles.fillColor = [226, 243, 233]; }
          if(info.kind === "card"){ data.cell.styles.fillColor = [226, 236, 250]; }
          if(info.kind === "sinpe"){ data.cell.styles.fillColor = [234, 230, 250]; }
          if(info.kind === "warn"){ data.cell.styles.fillColor = [246, 239, 222]; }
          if(info.kind === "investment"){ data.cell.styles.fillColor = [236, 244, 238]; }
          if(info.kind === "net" || info.kind === "investment-total"){
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fontSize = 11;
            const value = data.column.index === 1 ? info.dayValue : info.monthValue;
            if(data.column.index === 0){
              data.cell.styles.fillColor = [236, 240, 244];
            }else{
              data.cell.styles.fillColor = value < 0 ? [251, 227, 227] : [229, 242, 233];
              data.cell.styles.textColor = value < 0 ? RED : GREEN;
            }
          }
        }
      });

      /* --- Firmas --- */
      let signY = doc.lastAutoTable.finalY + 38;
      if(signY > pageHeight - 25){ doc.addPage(); signY = 60; }
      doc.setDrawColor(120, 120, 120);
      doc.line(left, signY, left + 70, signY);
      doc.line(right - 70, signY, right, signY);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(90, 90, 90);
      doc.text("Firma Cajero(a) / Operador", left + 35, signY + 5, { align: "center" });
      doc.text("Firma Encargado / Administrador", right - 35, signY + 5, { align: "center" });

      if(includeInvestmentDetails){
        doc.addPage();
        doc.setTextColor(15, 20, 24);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(15);
        doc.text("Detalle de aportes de inversión", left, 20);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(90, 90, 90);
        doc.text(`Total vigente: ${investmentMoney(investmentContributions
          .filter(item => item && !item.anulado)
          .reduce((sum, item) => sum + (Number(item.monto) || 0), 0))}`, left, 27);
        const contributionRows = [...investmentContributions]
          .sort((a, b) => Number(b.fecha) - Number(a.fecha))
          .map(item => [
            localDateKey(item.fecha)
              ? new Date(Number(item.fecha)).toLocaleDateString("es-CR")
              : "Fecha no válida",
            String(item.socioNombre || ""),
            pdfMoney(item.monto),
            String(item.descripcion || ""),
            item.anulado ? "Anulado" : "Vigente"
          ]);
        doc.autoTable({
          startY: 32,
          margin: { left, right: left },
          head: [["Fecha", "Socio", "Monto", "Descripción", "Estado"]],
          body: contributionRows.length
            ? contributionRows
            : [[{ content: "Sin aportes registrados.", colSpan: 5, styles: { halign: "center", textColor: [120, 120, 120] } }]],
          theme: "grid",
          styles: { font: "helvetica", fontSize: 9, cellPadding: 2.8, overflow: "linebreak" },
          headStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
          columnStyles: { 0: { cellWidth: 24 }, 1: { cellWidth: 35 }, 2: { halign: "right", cellWidth: 32 }, 4: { cellWidth: 22 } },
          didParseCell: data => {
            if(data.section !== "body") return;
            const row = contributionRows[data.row.index];
            if(row && row[4] === "Anulado") data.cell.styles.textColor = [120, 120, 120];
          }
        });
      }

      /* --- Detalle: ventas del turno --- */
      doc.addPage();
      doc.setTextColor(15, 20, 24);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("Ventas del turno abierto", left, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 90);
      doc.text(`Fecha de negocio: ${report.date}`, left, 27);

      const turnQty = salesToday.reduce((s, i) => s + (Number(i.qty) || 0), 0);
      const salesTableStyle = {
        theme: "striped",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.6 },
        headStyles: { fillColor: RED, textColor: [255, 255, 255] },
        footStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 248, 250] },
        columnStyles: { 0: { cellWidth: 20 }, 2: { halign: "center", cellWidth: 16 }, 3: { cellWidth: 28 }, 4: { halign: "right", cellWidth: 34 } }
      };
      doc.autoTable({
        ...salesTableStyle,
        startY: 32,
        margin: { left, right: left },
        head: [["Hora", "Producto", "Cant.", "Método", "Total"]],
        body: salesToday.length
          ? salesToday.map(s => [s.time || "", s.product, String(s.qty), paymentLabel(s), pdfMoney(s.total)])
          : [[{ content: "Sin ventas registradas en el turno actual.", colSpan: 5, styles: { halign: "center", textColor: [120, 120, 120] } }]],
        foot: [["", "TOTAL DEL TURNO", String(turnQty), "", pdfMoney(f.ventasHoy)]],
        showFoot: "lastPage"
      });

      /* --- Detalle: acumulado del mes por producto --- */
      doc.addPage();
      doc.setTextColor(15, 20, 24);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("Acumulado del mes por producto", left, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 90);
      doc.text(report.monthLabel, left, 27);

      const monthQty = monthRows.reduce((s, r) => s + (Number(r.qty) || 0), 0);
      doc.autoTable({
        startY: 32,
        margin: { left, right: left },
        head: [["Producto", "Cant.", "Total acumulado"]],
        body: monthRows.length
          ? monthRows.map(r => [r.product, String(r.qty), pdfMoney(r.total)])
          : [[{ content: "Todavía no hay ventas acumuladas este mes.", colSpan: 3, styles: { halign: "center", textColor: [120, 120, 120] } }]],
        foot: [["TOTAL DEL MES", String(monthQty), pdfMoney(f.ventasMes)]],
        showFoot: "lastPage",
        theme: "striped",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.6 },
        headStyles: { fillColor: RED, textColor: [255, 255, 255] },
        footStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 248, 250] },
        columnStyles: { 1: { halign: "center", cellWidth: 20 }, 2: { halign: "right", cellWidth: 44 } }
      });

      /* --- Detalle: ventas del mes por día --- */
      doc.addPage();
      doc.setTextColor(15, 20, 24);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("Ventas del mes por día", left, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 90);
      doc.text(report.monthLabel, left, 27);

      const salesByBusinessDate = new Map();
      const turnsByBusinessDate = new Map();
      const cashClosures = getCashClosuresForCurrentMonth();
      const ensureBusinessDate = businessDate => {
        if(!businessDate) return null;
        if(!salesByBusinessDate.has(businessDate)) salesByBusinessDate.set(businessDate, []);
        if(!turnsByBusinessDate.has(businessDate)) turnsByBusinessDate.set(businessDate, new Map());
        return salesByBusinessDate.get(businessDate);
      };
      const addTurnToBusinessDate = (businessDate, shiftId, openedAt) => {
        ensureBusinessDate(businessDate);
        const turns = turnsByBusinessDate.get(businessDate);
        if(!turns || !shiftId) return;
        const existing = turns.get(shiftId);
        turns.set(shiftId, {
          id: shiftId,
          openedAt: existing ? existing.openedAt || Number(openedAt) || 0 : Number(openedAt) || 0
        });
      };
      salesMonth.forEach(sale => {
        const businessDate = sale.businessDate;
        const salesForDate = ensureBusinessDate(businessDate);
        if(!salesForDate) return;
        salesForDate.push(sale);
        addTurnToBusinessDate(businessDate, sale.dayId || "legacy-" + businessDate, sale.openedAt);
      });

      cashClosures.forEach(closure => addTurnToBusinessDate(
        closure.businessDate, closure.dayId, closure.openedAt
      ));

      let dayTableY = 33;
      const minimumDayBlockHeight = 66;
      Array.from(salesByBusinessDate.entries())
        .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
        .forEach(([businessDate, salesForDate]) => {
          if(pageHeight - dayTableY < minimumDayBlockHeight){
            doc.addPage();
            dayTableY = 20;
          }

          const dateLabel = new Date(businessDate + "T00:00:00")
            .toLocaleDateString("es-CR", { day: "2-digit", month: "2-digit", year: "numeric" });
          doc.setFont("helvetica", "bold");
          doc.setFontSize(10);
          doc.setTextColor(DARK[0], DARK[1], DARK[2]);
          doc.text(`Fecha de negocio: ${dateLabel}`, left, dayTableY + 4);

          const salesByTurn = new Map();
          salesForDate.forEach(sale => {
            const shiftId = sale.dayId || "legacy-" + businessDate;
            const turnSales = salesByTurn.get(shiftId) || [];
            turnSales.push(sale);
            salesByTurn.set(shiftId, turnSales);
          });
          const turnMetadata = turnsByBusinessDate.get(businessDate) || new Map();
          const turns = Array.from(turnMetadata.values())
            .sort((a, b) => a.openedAt - b.openedAt || String(a.id).localeCompare(String(b.id)))
            .map(turn => ({ ...turn, sales: salesByTurn.get(turn.id) || [] }));
          turns.forEach((turn, turnIndex) => {
            if(pageHeight - dayTableY < 35){
              doc.addPage();
              dayTableY = 20;
              doc.setFont("helvetica", "bold");
              doc.setFontSize(10);
              doc.setTextColor(DARK[0], DARK[1], DARK[2]);
              doc.text(`Fecha de negocio: ${dateLabel}`, left, dayTableY + 4);
            }
            const turnLabel = `Turno ${turnIndex + 1}`;
            doc.setFont("helvetica", "bold");
            doc.setFontSize(9);
            doc.setTextColor(DARK[0], DARK[1], DARK[2]);
            doc.text(turnLabel, left, dayTableY + 11);

            const turnBody = turn.sales.length
              ? turn.sales.sort((a, b) =>
                String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
                || (Number(a.ts) || 0) - (Number(b.ts) || 0))
                .map(sale => [
                  sale.time || "", sale.product, String(sale.qty), paymentLabel(sale), pdfMoney(sale.total)
                ])
              : [[{
                content: "Sin ventas registradas en este turno.",
                colSpan: 5,
                styles: { halign: "center", textColor: [120, 120, 120] }
              }]];

            doc.autoTable({
              ...salesTableStyle,
              startY: dayTableY + 14,
              margin: { left, right: left },
              head: [["Hora", "Producto", "Cant.", "Método", "Total"]],
              body: turnBody,
              foot: [["", "TOTAL DEL TURNO",
                String(turn.sales.reduce((sum, sale) => sum + (Number(sale.qty) || 0), 0)),
                "", pdfMoney(sumTotal(turn.sales))]],
              showFoot: "lastPage"
            });

            const closure = cashClosures.find(item => item.dayId === turn.id);
            if(closure){
              const amounts = closure.cashClose && closure.cashClose.amounts || {};
              doc.autoTable({
                startY: doc.lastAutoTable.finalY + 2,
                margin: { left, right: left },
                head: [["Caja de cierre", "Efectivo", "Tarjeta", "SINPE"]],
                body: [[
                  turnLabel,
                  pdfMoney(Number(amounts.cash) || 0),
                  pdfMoney(Number(amounts.card) || 0),
                  pdfMoney(Number(amounts.sinpe) || 0)
                ]],
                pageBreak: "avoid",
                theme: "grid",
                styles: { font: "helvetica", fontSize: 8, cellPadding: 2, lineColor: [210, 215, 222], lineWidth: 0.2 },
                headStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
                columnStyles: {
                  0: { cellWidth: 65 },
                  1: { halign: "right", cellWidth: 36 },
                  2: { halign: "right", cellWidth: 36 },
                  3: { halign: "right", cellWidth: 36 }
                }
              });
            }
            dayTableY = doc.lastAutoTable.finalY + 8;
          });
        });

      const monthSalesQty = salesMonth.reduce((sum, sale) => sum + (Number(sale.qty) || 0), 0);
      if(pageHeight - dayTableY < 16){
        doc.addPage();
        dayTableY = 20;
      }
      doc.autoTable({
        startY: dayTableY,
        margin: { left, right: left },
        body: [["TOTAL VENTAS DEL MES", pdfMoney(sumTotal(salesMonth))]],
        theme: "plain",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.6, fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
        columnStyles: { 0: { cellWidth: 128 }, 1: { halign: "right", cellWidth: 46 } }
      });

      /* --- Detalle: gastos del día --- */
      doc.addPage();
      doc.setTextColor(15, 20, 24);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("Gastos del día", left, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 90);
      doc.text(`Fecha del reporte: ${report.date}`, left, 27);

      doc.autoTable({
        startY: 32,
        margin: { left, right: left },
        head: [["Fecha", "Hora", "Descripción", "Categoría", "Cant.", "Importe"]],
        body: expensesToday.length
          ? expensesToday.map(expense => {
            const row = expenseReportRow(expense);
            return [row.date, row.time, row.description, row.category, String(row.qty), pdfMoney(row.amount)];
          })
          : [[{ content: "Sin gastos registrados durante este día.", colSpan: 6, styles: { halign: "center", textColor: [120, 120, 120] } }]],
        foot: [["", "", "", "", "TOTAL DEL DÍA", pdfMoney(expensesTodayTotal)]],
        showFoot: "lastPage",
        theme: "striped",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.6 },
        headStyles: { fillColor: RED, textColor: [255, 255, 255] },
        footStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 248, 250] },
        columnStyles: {
          0: { cellWidth: 24 }, 1: { cellWidth: 16 },
          3: { cellWidth: 25 }, 4: { halign: "center", cellWidth: 14 },
          5: { halign: "right", cellWidth: 32 }
        }
      });

      /* --- Detalle: gastos del mes --- */
      doc.addPage();
      doc.setTextColor(15, 20, 24);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("Gastos del mes", left, 20);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 90);
      doc.text(report.monthLabel, left, 27);

      doc.autoTable({
        startY: 32,
        margin: { left, right: left },
        head: [["Fecha", "Hora", "Descripción", "Categoría", "Cant.", "Importe"]],
        body: expensesMonth.length
          ? expensesMonth.map(expense => {
            const row = expenseReportRow(expense);
            return [row.date, row.time, row.description, row.category, String(row.qty), pdfMoney(row.amount)];
          })
          : [[{ content: "Sin gastos registrados durante este mes.", colSpan: 6, styles: { halign: "center", textColor: [120, 120, 120] } }]],
        foot: [["", "", "", "", "TOTAL DEL MES", pdfMoney(expensesMonthTotal)]],
        showFoot: "lastPage",
        theme: "striped",
        styles: { font: "helvetica", fontSize: 9, cellPadding: 2.6 },
        headStyles: { fillColor: RED, textColor: [255, 255, 255] },
        footStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 248, 250] },
        columnStyles: {
          0: { cellWidth: 24 }, 1: { cellWidth: 16 },
          3: { cellWidth: 25 }, 4: { halign: "center", cellWidth: 14 },
          5: { halign: "right", cellWidth: 32 }
        }
      });

      /* --- Pie de página en todas las hojas --- */
      const pages = doc.internal.getNumberOfPages();
      for(let i = 1; i <= pages; i++){
        doc.setPage(i);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(120, 120, 120);
        doc.text(`Volcano Vibes - Reporte de ventas - Página ${i} de ${pages}`, pageWidth / 2, pageHeight - 8, { align: "center" });
      }

      doc.save(`volcano-vibes-reporte-${getOpenDay().businessDate}.pdf`);
    }catch(err){
      console.error("Error al generar el PDF:", err);
      toast("No se pudo generar el PDF: " + (err && err.message ? err.message : "error desconocido"));
    }
  });

  /* =========================================================
     Exportar Excel (xlsx-js-style)
     ========================================================= */
  document.getElementById("btnXlsx").addEventListener("click", () => {
    try{
      if(typeof XLSX === "undefined"){
        toast("No se pudo cargar la librería de Excel. Revisa tu conexión a internet.");
        return;
      }

      const f = getFinancials();
      const report = getReportContext();
      const salesToday = [...getTodaySales()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
      const salesMonth = getMonthSales().sort((a, b) => {
        const dateOrder = String(a.businessDate || "").localeCompare(String(b.businessDate || ""));
        return dateOrder || String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
          || (Number(a.ts) || 0) - (Number(b.ts) || 0);
      });
      const monthRows = getMonthRows(loadDay());
      const expensesToday = getTodayExpenses();
      const expensesMonth = getMonthExpenses();
      const expensesTodayTotal = sumTotal(expensesToday);
      const expensesMonthTotal = sumTotal(expensesMonth);

      const FMT = '"₡"#,##0;[Red]-"₡"#,##0';
      const fill = rgb => ({ patternType: "solid", fgColor: { rgb } });
      const thin = { style: "thin", color: { rgb: "D5DCE4" } };
      const box = { top: thin, bottom: thin, left: thin, right: thin };
      const font = (opts) => Object.assign({ name: "Calibri", sz: 11, color: { rgb: "263445" } }, opts || {});

      const setStyle = (ws, r, c, style) => {
        const addr = XLSX.utils.encode_cell({ r, c });
        if(!ws[addr]) ws[addr] = { t: "s", v: "" };
        ws[addr].s = style;
      };
      const setRow = (ws, r, fromC, toC, style) => {
        for(let c = fromC; c <= toC; c++) setStyle(ws, r, c, style);
      };

      /* ----- Hoja 1: Resumen ----- */
      const rows = [];
      rows.push(["Volcano Vibes", "", ""]);                                            // 0
      rows.push(["Comidas Rápidas · Reporte de ventas y ganancias", "", ""]);          // 1
      rows.push(["Fecha", report.date, ""]);                                           // 2
      rows.push(["Hora", report.time + " (Costa Rica)", ""]);                          // 3
      rows.push(["Turno", report.shift, ""]);                                          // 4
      rows.push(["Cajero", report.cashier, ""]);                                       // 5
      rows.push(["", "", ""]);                                                         // 6
      rows.push(["RESUMEN FINANCIERO", "Hoy · " + report.date, "Mes · " + report.monthLabel]); // 7

      const lines = [
        { kind: "sales", label: "Ventas totales", d: f.ventasHoy, m: f.ventasMes },
        { kind: "cash", label: "Pagos en efectivo", d: f.pagosHoy.cash, m: f.pagosMes.cash },
        { kind: "card", label: "Pagos con tarjeta", d: f.pagosHoy.card, m: f.pagosMes.card },
        { kind: "sinpe", label: "Pagos por SINPE", d: f.pagosHoy.sinpe, m: f.pagosMes.sinpe }
      ];
      if(f.pagosHoy.unclassified > 0 || f.pagosMes.unclassified > 0){
        lines.push({ kind: "warn", label: "Ventas sin método de pago registrado", d: f.pagosHoy.unclassified, m: f.pagosMes.unclassified });
      }
      lines.push({ kind: "expense", label: "(-) Gastos registrados", d: f.gastosHoy, m: f.gastosMes });
      lines.push({ kind: "net", label: "(=) Ganancia neta (Ventas - Gastos)", d: f.gananciaHoy, m: f.gananciaMes });

      const firstLine = rows.length; // 8
      lines.forEach(l => rows.push([l.label, l.d, l.m]));
      const lastLine = rows.length - 1;
      rows.push(["", "", ""]);                                                        // espacio
      const signLineRow = rows.length; rows.push(["", "", ""]);                        // línea de firma
      const signLabelRow = rows.length; rows.push(["Firma Cajero(a) / Operador", "", "Firma Encargado / Administrador"]);

      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws["!cols"] = [{ wch: 42 }, { wch: 26 }, { wch: 34 }];
      ws["!merges"] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 2 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 2 } },
        { s: { r: 2, c: 1 }, e: { r: 2, c: 2 } },
        { s: { r: 3, c: 1 }, e: { r: 3, c: 2 } },
        { s: { r: 4, c: 1 }, e: { r: 4, c: 2 } },
        { s: { r: 5, c: 1 }, e: { r: 5, c: 2 } }
      ];
      ws["!rows"] = [];
      ws["!rows"][0] = { hpt: 34 };
      ws["!rows"][1] = { hpt: 22 };
      ws["!rows"][7] = { hpt: 26 };
      ws["!rows"][signLineRow] = { hpt: 38 };
      ws["!rows"][signLabelRow] = { hpt: 22 };

      setRow(ws, 0, 0, 2, { font: font({ name: "Calibri", sz: 20, bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), alignment: { horizontal: "left", vertical: "center", indent: 1 } });
      setRow(ws, 1, 0, 2, { font: font({ sz: 11, color: { rgb: "FFE2CF" } }), fill: fill("293A4D"), alignment: { horizontal: "left", vertical: "center", indent: 1 } });
      for(let r = 2; r <= 5; r++){
        setStyle(ws, r, 0, { font: font({ sz: 10, bold: true, color: { rgb: "526276" } }), fill: fill("EEF2F6"), border: box, alignment: { vertical: "center", indent: 1 } });
        setStyle(ws, r, 1, { font: font(), fill: fill("F7F9FB"), border: box, alignment: { horizontal: "left", vertical: "center", indent: 1 } });
        setStyle(ws, r, 2, { font: font(), fill: fill("F7F9FB"), border: box });
      }
      setStyle(ws, 7, 0, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box, alignment: { horizontal: "left", vertical: "center", indent: 1 } });
      setStyle(ws, 7, 1, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box, alignment: { horizontal: "right", vertical: "center", wrapText: true } });
      setStyle(ws, 7, 2, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box, alignment: { horizontal: "right", vertical: "center", wrapText: true } });

      lines.forEach((l, i) => {
        const r = firstLine + i;
        let bg = "FFFFFF", color = "263445", bold = false, sz = 11;
        if(l.kind === "sales"){ bg = "F1F5F8"; bold = true; }
        if(l.kind === "cash"){ bg = "E2F3E9"; color = "1F6B4A"; bold = true; }
        if(l.kind === "card"){ bg = "E2ECFA"; color = "2152A0"; bold = true; }
        if(l.kind === "sinpe"){ bg = "EAE6FA"; color = "4936A8"; bold = true; }
        if(l.kind === "warn"){ bg = "F6EFDE"; color = "825915"; }
        if(l.kind === "net"){ bold = true; sz = 12; }
        ws["!rows"][r] = { hpt: l.kind === "net" ? 28 : 22 };
        setStyle(ws, r, 0, { font: font({ sz, bold, color: { rgb: color } }), fill: fill(l.kind === "net" ? "ECF0F4" : bg), border: box, alignment: { horizontal: "left", vertical: "center", indent: 1 } });
        [[1, l.d], [2, l.m]].forEach(([c, value]) => {
          let cellColor = color, cellBg = bg;
          if(l.kind === "net"){
            cellColor = value < 0 ? "B63835" : "237653";
            cellBg = value < 0 ? "FBE3E3" : "E5F2E9";
          }
          setStyle(ws, r, c, { font: font({ sz, bold: true, color: { rgb: cellColor } }), fill: fill(cellBg), border: box, numFmt: FMT, alignment: { horizontal: "right", vertical: "center" } });
        });
      });

      const signBorder = { bottom: { style: "thin", color: { rgb: "657487" } } };
      setStyle(ws, signLineRow, 0, { font: font(), border: signBorder });
      setStyle(ws, signLineRow, 2, { font: font(), border: signBorder });
      [0, 2].forEach(c => setStyle(ws, signLabelRow, c, { font: font({ sz: 9, italic: true, color: { rgb: "657487" } }), alignment: { horizontal: "center", vertical: "center" } }));

      /* ----- Hoja 2: Ventas del turno ----- */
      const turnHead = ["Fecha", "Hora", "Producto", "Cantidad", "Precio unitario", "Método de pago", "Total"];
      const turnRows = [turnHead];
      salesToday.forEach(s => turnRows.push([
        s.businessDate || "", s.time || "", s.product, Number(s.qty) || 0, Number(s.unit) || 0, paymentLabel(s), Number(s.total) || 0
      ]));
      const turnTotalRow = turnRows.length;
      turnRows.push(["", "", "TOTAL DEL TURNO", salesToday.reduce((s, i) => s + (Number(i.qty) || 0), 0), "", "", f.ventasHoy]);
      const wsTurn = XLSX.utils.aoa_to_sheet(turnRows);
      wsTurn["!cols"] = [{ wch: 12 }, { wch: 9 }, { wch: 40 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
      for(let c = 0; c < turnHead.length; c++){
        setStyle(wsTurn, 0, c, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("B63835"), border: box, alignment: { horizontal: c >= 3 ? "center" : "left", vertical: "center", wrapText: true } });
      }
      for(let r = 1; r < turnTotalRow; r++){
        for(let c = 0; c < turnHead.length; c++){
          const money = c === 4 || c === 6;
          setStyle(wsTurn, r, c, {
            font: font(), border: box, fill: fill(r % 2 === 0 ? "F7F8FA" : "FFFFFF"),
            numFmt: money ? FMT : undefined,
            alignment: { horizontal: money ? "right" : c === 3 ? "center" : "left", vertical: "center" }
          });
        }
      }
      for(let c = 0; c < turnHead.length; c++){
        const money = c === 6;
        setStyle(wsTurn, turnTotalRow, c, {
          font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box,
          numFmt: money ? FMT : undefined,
          alignment: { horizontal: money ? "right" : c === 3 ? "center" : "left", vertical: "center" }
        });
      }
      if(salesToday.length){ wsTurn["!autofilter"] = { ref: "A1:G" + (salesToday.length + 1) }; }

      /* ----- Hoja 3: Acumulado del mes ----- */
      const monthHead = ["Producto", "Cantidad", "Total acumulado"];
      const monthSheetRows = [monthHead];
      monthRows.forEach(r => monthSheetRows.push([r.product, Number(r.qty) || 0, Number(r.total) || 0]));
      const monthTotalRow = monthSheetRows.length;
      monthSheetRows.push(["TOTAL DEL MES", monthRows.reduce((s, r) => s + (Number(r.qty) || 0), 0), f.ventasMes]);
      const wsMonth = XLSX.utils.aoa_to_sheet(monthSheetRows);
      wsMonth["!cols"] = [{ wch: 42 }, { wch: 12 }, { wch: 20 }];
      for(let c = 0; c < 3; c++){
        setStyle(wsMonth, 0, c, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("B63835"), border: box, alignment: { horizontal: c === 0 ? "left" : c === 1 ? "center" : "right", vertical: "center" } });
      }
      for(let r = 1; r < monthTotalRow; r++){
        setStyle(wsMonth, r, 0, { font: font(), border: box, fill: fill(r % 2 === 0 ? "F7F8FA" : "FFFFFF"), alignment: { horizontal: "left", vertical: "center" } });
        setStyle(wsMonth, r, 1, { font: font(), border: box, fill: fill(r % 2 === 0 ? "F7F8FA" : "FFFFFF"), alignment: { horizontal: "center", vertical: "center" } });
        setStyle(wsMonth, r, 2, { font: font(), border: box, fill: fill(r % 2 === 0 ? "F7F8FA" : "FFFFFF"), numFmt: FMT, alignment: { horizontal: "right", vertical: "center" } });
      }
      setStyle(wsMonth, monthTotalRow, 0, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box, alignment: { horizontal: "left", vertical: "center" } });
      setStyle(wsMonth, monthTotalRow, 1, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box, alignment: { horizontal: "center", vertical: "center" } });
      setStyle(wsMonth, monthTotalRow, 2, { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill("162334"), border: box, numFmt: FMT, alignment: { horizontal: "right", vertical: "center" } });

      /* ----- Hoja 4: Ventas del mes por día ----- */
      const salesMonthHead = ["Hora", "Producto", "Cant.", "Método", "Total"];
      const salesMonthSheetRows = [["Ventas del mes por día"], [report.monthLabel], []];
      const salesMonthRowTypes = [];
      const salesByBusinessDate = new Map();
      salesMonth.forEach(sale => {
        const salesForDate = salesByBusinessDate.get(sale.businessDate) || [];
        salesForDate.push(sale);
        salesByBusinessDate.set(sale.businessDate, salesForDate);
      });
      Array.from(salesByBusinessDate.entries())
        .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
        .forEach(([businessDate, salesForDate]) => {
          const dateLabel = new Date(businessDate + "T00:00:00")
            .toLocaleDateString("es-CR", { day: "2-digit", month: "2-digit", year: "numeric" });
          const dateRow = salesMonthSheetRows.length;
          salesMonthSheetRows.push([`Fecha de negocio: ${dateLabel}`]);
          salesMonthRowTypes.push({ row: dateRow, type: "date" });

          const salesByTurn = new Map();
          salesForDate.forEach(sale => {
            const turnSales = salesByTurn.get(sale.dayId) || [];
            turnSales.push(sale);
            salesByTurn.set(sale.dayId, turnSales);
          });
          const hasMultipleTurns = salesForDate.every(sale => sale.dayId)
            && salesByTurn.size > 1;
          const turns = hasMultipleTurns
            ? Array.from(salesByTurn.values()).sort((turnA, turnB) => {
              const firstA = [...turnA].sort((a, b) =>
                String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
                || (Number(a.ts) || 0) - (Number(b.ts) || 0))[0];
              const firstB = [...turnB].sort((a, b) =>
                String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
                || (Number(a.ts) || 0) - (Number(b.ts) || 0))[0];
              return String(firstA.time || "").localeCompare(String(firstB.time || ""), "es", { numeric: true })
                || (Number(firstA.ts) || 0) - (Number(firstB.ts) || 0);
            })
            : [salesForDate];
          let salesRowCount = 0;
          turns.forEach((turnSales, turnIndex) => {
            if(hasMultipleTurns){
              const turnRow = salesMonthSheetRows.length;
              salesMonthSheetRows.push([`Turno ${turnIndex + 1}`]);
              salesMonthRowTypes.push({ row: turnRow, type: "turn" });
            }
            const headerRow = salesMonthSheetRows.length;
            salesMonthSheetRows.push(salesMonthHead);
            salesMonthRowTypes.push({ row: headerRow, type: "head" });
            turnSales.sort((a, b) =>
              String(a.time || "").localeCompare(String(b.time || ""), "es", { numeric: true })
              || (Number(a.ts) || 0) - (Number(b.ts) || 0))
              .forEach(sale => {
                const saleRow = salesMonthSheetRows.length;
                salesMonthSheetRows.push([
                  sale.time || "", sale.product, Number(sale.qty) || 0,
                  paymentLabel(sale), Number(sale.total) || 0
                ]);
                salesMonthRowTypes.push({ row: saleRow, type: "sale", index: salesRowCount++ });
              });
          });

          const dayTotalRow = salesMonthSheetRows.length;
          salesMonthSheetRows.push([
            "", "TOTAL DEL DÍA",
            salesForDate.reduce((sum, sale) => sum + (Number(sale.qty) || 0), 0),
            "", sumTotal(salesForDate)
          ]);
          salesMonthRowTypes.push({ row: dayTotalRow, type: "dayTotal" });
        });

      const salesMonthTotalRow = salesMonthSheetRows.length;
      salesMonthSheetRows.push([
        "", "TOTAL VENTAS DEL MES",
        salesMonth.reduce((sum, sale) => sum + (Number(sale.qty) || 0), 0),
        "", sumTotal(salesMonth)
      ]);
      salesMonthRowTypes.push({ row: salesMonthTotalRow, type: "monthTotal" });
      const wsSalesMonth = XLSX.utils.aoa_to_sheet(salesMonthSheetRows);
      wsSalesMonth["!cols"] = [{ wch: 10 }, { wch: 42 }, { wch: 10 }, { wch: 18 }, { wch: 18 }];
      wsSalesMonth["!merges"] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
        ...salesMonthRowTypes
          .filter(row => row.type === "date" || row.type === "turn")
          .map(row => ({ s: { r: row.row, c: 0 }, e: { r: row.row, c: 4 } }))
      ];
      setRow(wsSalesMonth, 0, 0, 4, {
        font: font({ sz: 16, bold: true, color: { rgb: "FFFFFF" } }),
        fill: fill("162334"), border: box,
        alignment: { horizontal: "left", vertical: "center", indent: 1 }
      });
      setRow(wsSalesMonth, 1, 0, 4, {
        font: font({ sz: 11, color: { rgb: "526276" } }),
        fill: fill("EEF2F6"), border: box,
        alignment: { horizontal: "left", vertical: "center", indent: 1 }
      });
      salesMonthRowTypes.forEach(({ row, type, index }) => {
        if(type === "date"){
          setRow(wsSalesMonth, row, 0, 4, {
            font: font({ bold: true, color: { rgb: "FFFFFF" } }),
            fill: fill("293A4D"), border: box,
            alignment: { horizontal: "left", vertical: "center", indent: 1 }
          });
        }else if(type === "turn"){
          setRow(wsSalesMonth, row, 0, 4, {
            font: font({ bold: true, color: { rgb: "263445" } }),
            fill: fill("ECF0F4"), border: box,
            alignment: { horizontal: "left", vertical: "center", indent: 1 }
          });
        }else if(type === "head"){
          for(let column = 0; column < salesMonthHead.length; column++){
            setStyle(wsSalesMonth, row, column, {
              font: font({ bold: true, color: { rgb: "FFFFFF" } }),
              fill: fill("B63835"), border: box,
              alignment: { horizontal: column === 2 ? "center" : column === 4 ? "right" : "left", vertical: "center", wrapText: true }
            });
          }
        }else{
          const isTotal = type === "dayTotal" || type === "monthTotal";
          for(let column = 0; column < salesMonthHead.length; column++){
            const money = column === 4;
            setStyle(wsSalesMonth, row, column, {
              font: font({ bold: isTotal, color: isTotal ? { rgb: "FFFFFF" } : { rgb: "263445" } }),
              fill: fill(isTotal ? "162334" : index % 2 === 0 ? "FFFFFF" : "F7F8FA"),
              border: box,
              numFmt: money ? FMT : undefined,
              alignment: { horizontal: money ? "right" : column === 2 ? "center" : "left", vertical: "center" }
            });
          }
        }
      });

      const expenseSheet = (expenses, total, totalLabel) => {
        const headers = ["Fecha", "Hora", "Descripción", "Categoría", "Cantidad", "Importe"];
        const rows = [headers];
        expenses.forEach(expense => {
          const row = expenseReportRow(expense);
          rows.push([row.date, row.time, row.description, row.category, row.qty, row.amount]);
        });
        const totalRow = rows.length;
        rows.push(["", "", "", "", totalLabel, total]);
        const worksheet = XLSX.utils.aoa_to_sheet(rows);
        worksheet["!cols"] = [{ wch: 14 }, { wch: 10 }, { wch: 38 }, { wch: 22 }, { wch: 12 }, { wch: 16 }];
        headers.forEach((header, column) => {
          setStyle(worksheet, 0, column, {
            font: font({ bold: true, color: { rgb: "FFFFFF" } }),
            fill: fill("B63835"),
            border: box,
            alignment: { horizontal: column === 4 ? "center" : column === 5 ? "right" : "left", vertical: "center", wrapText: true }
          });
        });
        for(let row = 1; row < totalRow; row++){
          for(let column = 0; column < headers.length; column++){
            const money = column === 5;
            setStyle(worksheet, row, column, {
              font: font(),
              border: box,
              fill: fill(row % 2 === 0 ? "F7F8FA" : "FFFFFF"),
              numFmt: money ? FMT : undefined,
              alignment: { horizontal: money ? "right" : column === 4 ? "center" : "left", vertical: "center" }
            });
          }
        }
        for(let column = 0; column < headers.length; column++){
          const money = column === 5;
          setStyle(worksheet, totalRow, column, {
            font: font({ bold: true, color: { rgb: "FFFFFF" } }),
            fill: fill("162334"),
            border: box,
            numFmt: money ? FMT : undefined,
            alignment: { horizontal: money ? "right" : column === 4 ? "center" : "left", vertical: "center" }
          });
        }
        worksheet["!autofilter"] = { ref: "A1:F" + totalRow };
        return worksheet;
      };
      const wsExpensesDay = expenseSheet(expensesToday, expensesTodayTotal, "TOTAL DEL DÍA");
      const wsExpensesMonth = expenseSheet(expensesMonth, expensesMonthTotal, "TOTAL DEL MES");

      const cashClosureHeaders = [
        "Fecha del turno", "Fecha y hora del cierre", "Efectivo", "Tarjeta", "SINPE", "Total informado"
      ];
      const cashClosureRows = getCashClosuresForCurrentMonth().map(closure => {
        const amounts = closure.cashClose && closure.cashClose.amounts;
        const closeDate = displayCashCloseDate(closure);
        if(!amounts || typeof amounts !== "object"){
          return [displayBusinessDate(closure.businessDate), closeDate, "No registrado", "No registrado", "No registrado", "—"];
        }
        const cash = Number(amounts.cash) || 0;
        const card = Number(amounts.card) || 0;
        const sinpe = Number(amounts.sinpe) || 0;
        return [displayBusinessDate(closure.businessDate), closeDate, cash, card, sinpe, cash + card + sinpe];
      });
      const cashClosureSheetRows = [
        cashClosureHeaders,
        ...(cashClosureRows.length ? cashClosureRows : [["No hay cierres registrados este mes.", "", "", "", "", ""]])
      ];
      const wsCashClosures = XLSX.utils.aoa_to_sheet(cashClosureSheetRows);
      wsCashClosures["!cols"] = [{ wch: 16 }, { wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 20 }];
      cashClosureHeaders.forEach((header, column) => {
        setStyle(wsCashClosures, 0, column, {
          font: font({ bold: true, color: { rgb: "FFFFFF" } }),
          fill: fill("B63835"),
          border: box,
          alignment: { horizontal: column >= 2 ? "right" : "left", vertical: "center", wrapText: true }
        });
      });
      for(let row = 1; row < cashClosureSheetRows.length; row++){
        for(let column = 0; column < cashClosureHeaders.length; column++){
          const isMoney = column >= 2 && typeof cashClosureSheetRows[row][column] === "number";
          setStyle(wsCashClosures, row, column, {
            font: font(),
            border: box,
            fill: fill(row % 2 === 0 ? "F7F8FA" : "FFFFFF"),
            numFmt: isMoney ? FMT : undefined,
            alignment: { horizontal: isMoney ? "right" : "left", vertical: "center" }
          });
        }
      }
      if(cashClosureRows.length){
        wsCashClosures["!autofilter"] = { ref: "A1:F" + cashClosureSheetRows.length };
      }

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Resumen");
      XLSX.utils.book_append_sheet(wb, wsTurn, "Ventas del turno");
      XLSX.utils.book_append_sheet(wb, wsMonth, "Acumulado del mes");
      XLSX.utils.book_append_sheet(wb, wsSalesMonth, "Ventas del mes por día");
      XLSX.utils.book_append_sheet(wb, wsExpensesDay, "Gastos del día");
      XLSX.utils.book_append_sheet(wb, wsExpensesMonth, "Gastos del mes");
      XLSX.utils.book_append_sheet(wb, wsCashClosures, "Caja de cierre");
      XLSX.writeFile(wb, `volcano-vibes-reporte-${getOpenDay().businessDate}.xlsx`);
    }catch(err){
      console.error("Error al generar el Excel:", err);
      toast("No se pudo generar el Excel: " + (err && err.message ? err.message : "error desconocido"));
    }
  });

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function toast(msg){
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("toast--show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("toast--show"), 3500);
  }

  /* ---------- Init ---------- */
  setTab("day");
  renderAll();
  window.addEventListener("vv:cloud-sync", renderAll);
  window.addEventListener("vv:cloud-status", renderAll);
  window.addEventListener("vv:investment-contributions", renderAll);
  window.addEventListener("pagehide", disposeCashCloseSubscription);
  window.addEventListener("storage", event => {
    if(event.key === "vv_aportes_inversion") renderAll();
  });
})();
