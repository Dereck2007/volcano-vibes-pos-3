(function(){
  "use strict";

  const cashCloseForm = document.getElementById("cashCloseForm");
  const entriesBody = document.querySelector("#manualEntriesTable tbody");
  const totalsBody = document.querySelector("#manualTotalsTable tbody");
  const methodFilter = document.getElementById("manualMethodFilter");
  const shiftFilter = document.getElementById("manualShiftFilter");
  let methods = [];
  let entries = [];
  let cashCloseEntries = [];
  let manualPaymentsSyncError = null;
  let unsubscribeManualPayments = null;
  let unsubscribeCashClose = null;
  let manualPaymentsSubscriptionReady = false;
  let cashCloseSubscriptionReady = false;
  let cashCloseSyncError = null;
  let activeCashCloseShiftId = "";
  let isSavingCashClose = false;
  let toastTimer = null;

  function displayDateTime(timestamp){
    const value = Number(timestamp);
    return Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short" })
      : "—";
  }

  function displayDate(dateString){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || ""))) return "—";
    const [year, month, day] = dateString.split("-").map(Number);
    return new Date(year, month - 1, day, 12).toLocaleDateString("es-CR");
  }

  function displayTime(timestamp){
    const value = Number(timestamp);
    return Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      : "—";
  }

  function addOption(select, value, label){
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  }

  function currentShiftChoices(){
    const choices = new Map();
    const open = window.VV.getOpenDay();
    if(open && open.id && open.id !== "loading"){
      choices.set(open.id, {
        id: open.id,
        businessDate: open.businessDate,
        openedAt: Number(open.openedAt) || 0,
        isOpen: true
      });
    }
    window.VV.loadClosures().forEach(closure => {
      if(!closure || !closure.dayId || choices.has(closure.dayId)) return;
      choices.set(closure.dayId, {
        id: closure.dayId,
        businessDate: closure.businessDate || "",
        openedAt: Number(closure.openedAt) || 0,
        isOpen: false
      });
    });
    entries.forEach(entry => {
      if(!entry.shiftId || choices.has(entry.shiftId)) return;
      choices.set(entry.shiftId, {
        id: entry.shiftId,
        businessDate: entry.shiftBusinessDate || "",
        openedAt: Number(entry.shiftOpenedAt) || 0,
        isOpen: false
      });
    });
    return Array.from(choices.values()).sort((a, b) => b.openedAt - a.openedAt);
  }

  function renderHistory(){
    const historyStatus = document.getElementById("manualHistoryStatus");
    if(manualPaymentsSyncError){
      historyStatus.hidden = false;
      historyStatus.textContent = "No se pudo sincronizar el historial: "
        + (manualPaymentsSyncError.message || String(manualPaymentsSyncError));
    }else if(!manualPaymentsSubscriptionReady){
      historyStatus.hidden = false;
      historyStatus.textContent = "Conectando el historial con Firestore…";
    }else{
      historyStatus.hidden = true;
      historyStatus.textContent = "";
    }

    const choices = currentShiftChoices();
    let selectedShiftId = shiftFilter.value;
    if(!choices.some(choice => choice.id === selectedShiftId)){
      selectedShiftId = choices.length ? choices[0].id : "";
    }
    shiftFilter.replaceChildren();
    if(!choices.length){
      addOption(shiftFilter, "", manualPaymentsSubscriptionReady
        ? "No hay turnos disponibles" : "Esperando Firestore…");
      shiftFilter.disabled = true;
    }else{
      shiftFilter.disabled = false;
      choices.forEach(shift => {
        const label = `${shift.isOpen ? "Turno actual" : "Turno anterior"} · ${displayDate(shift.businessDate)} · ${displayTime(shift.openedAt)}`;
        addOption(shiftFilter, shift.id, label);
      });
      shiftFilter.value = selectedShiftId;
    }

    const methodNames = new Map(methods.map(method => [method.id, String(method.name || "Método anterior")]));
    entries.forEach(entry => {
      if(entry.methodId && !methodNames.has(entry.methodId)){
        methodNames.set(entry.methodId, String(entry.methodName || "Método anterior"));
      }
    });
    const selectedMethodId = methodFilter.value;
    methodFilter.replaceChildren();
    addOption(methodFilter, "", "Todos los métodos");
    Array.from(methodNames.entries())
      .sort((a, b) => a[1].localeCompare(b[1], "es"))
      .forEach(([id, name]) => addOption(methodFilter, id, name));
    if(methodNames.has(selectedMethodId)) methodFilter.value = selectedMethodId;

    const selectedEntries = entries.filter(entry => entry.shiftId === selectedShiftId
      && (!methodFilter.value || entry.methodId === methodFilter.value))
      .sort((a, b) => Number(b.recordedAt) - Number(a.recordedAt));
    const totals = new Map();
    selectedEntries.forEach(entry => {
      const key = entry.methodId || entry.methodName || "unknown";
      const total = totals.get(key) || {
        name: String(entry.methodName || methodNames.get(entry.methodId) || "Método anterior"),
        count: 0,
        amount: 0
      };
      total.count += 1;
      total.amount += Number(entry.amount) || 0;
      totals.set(key, total);
    });

    totalsBody.replaceChildren();
    Array.from(totals.values())
      .sort((a, b) => a.name.localeCompare(b.name, "es"))
      .forEach(total => {
        const row = document.createElement("tr");
        [total.name, String(total.count), window.VV.CRC(total.amount)].forEach((value, index) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          if(index > 0) cell.className = "num";
          row.appendChild(cell);
        });
        totalsBody.appendChild(row);
      });
    document.getElementById("emptyManualTotals").style.display = totals.size ? "none" : "block";

    entriesBody.replaceChildren();
    selectedEntries.forEach(entry => {
      const row = document.createElement("tr");
      const values = [
        displayDate(entry.shiftBusinessDate),
        displayTime(entry.shiftOpenedAt),
        displayDateTime(entry.recordedAt),
        String(entry.methodName || methodNames.get(entry.methodId) || "Método anterior"),
        window.VV.CRC(Number(entry.amount) || 0),
        String(entry.description || ""),
        String(entry.recordedBy || "—")
      ];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if(index === 4) cell.className = "num money";
        if(index === 5) cell.className = "manual-description";
        if(index === 6) cell.className = "manual-no-wrap";
        row.appendChild(cell);
      });
      entriesBody.appendChild(row);
    });
    document.getElementById("emptyManualEntries").style.display = selectedEntries.length ? "none" : "block";
  }

  function toast(message){
    const element = document.getElementById("toast");
    element.textContent = message;
    element.classList.add("toast--show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove("toast--show"), 4000);
  }

  function renderCashClose(){
    const open = window.VV.getOpenDay();
    const shiftConfirmed = open && open.id && open.id !== "loading" && Number(open.openedAt) > 0;
    const shiftId = shiftConfirmed ? open.id : "";
    if(shiftId !== activeCashCloseShiftId){
      cashCloseForm.reset();
      cashCloseForm.dataset.dirty = "false";
      activeCashCloseShiftId = shiftId;
    }

    const saved = cashCloseEntries.find(item => item.shiftId === shiftId);
    const savedAmounts = saved && saved.amounts && typeof saved.amounts === "object"
      ? saved.amounts : null;
    if(cashCloseForm.dataset.dirty !== "true"){
      document.getElementById("cashCloseCash").value = savedAmounts ? String(savedAmounts.cash) : "";
      document.getElementById("cashCloseCard").value = savedAmounts ? String(savedAmounts.card) : "";
      document.getElementById("cashCloseSinpe").value = savedAmounts ? String(savedAmounts.sinpe) : "";
    }

    document.getElementById("btnSaveCashClose").disabled =
      !shiftConfirmed || !cashCloseSubscriptionReady || !window.VV.isCloudReady() || isSavingCashClose;
    const status = document.getElementById("cashCloseStatus");
    if(cashCloseSyncError){
      status.textContent = "No se pudo sincronizar la caja de cierre: "
        + (cashCloseSyncError.message || String(cashCloseSyncError));
    }else if(!shiftConfirmed){
      status.textContent = "Esperando un turno abierto confirmado en Firestore.";
    }else if(!cashCloseSubscriptionReady){
      status.textContent = "Conectando la caja de cierre con Firestore…";
    }else if(isSavingCashClose){
      status.textContent = "Guardando los importes de cierre en Firestore…";
    }else if(cashCloseForm.dataset.dirty === "true"){
      status.textContent = saved
        ? "Hay cambios sin guardar; el reporte conservará el último cierre guardado."
        : "Hay importes sin guardar; no aparecerán en el reporte hasta guardarlos.";
    }else if(saved && savedAmounts){
      status.textContent = "Guardado manualmente "
        + displayDateTime(saved.savedAt) + ". La hora oficial será la del cierre del turno.";
    }else{
      status.textContent = "Sin cierre guardado para este turno. Si no lo ingresas, no se agregará ningún monto al reporte.";
    }
  }

  cashCloseForm.querySelectorAll("input").forEach(input => {
    input.addEventListener("input", () => {
      cashCloseForm.dataset.dirty = "true";
      renderCashClose();
    });
  });

  cashCloseForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = document.getElementById("btnSaveCashClose");
    if(isSavingCashClose || button.disabled) return;
    const amounts = {
      cash: Number(document.getElementById("cashCloseCash").value),
      card: Number(document.getElementById("cashCloseCard").value),
      sinpe: Number(document.getElementById("cashCloseSinpe").value)
    };
    if(Object.values(amounts).some(amount => !Number.isSafeInteger(amount) || amount < 0)){
      toast("Los tres montos deben ser enteros iguales o mayores que cero.");
      return;
    }

    const shift = window.VV.getOpenDay();
    isSavingCashClose = true;
    renderCashClose();
    try{
      const saved = await window.VV.saveCashCloseAmounts({
        expectedShiftId: shift.id,
        amounts
      });
      cashCloseEntries = cashCloseEntries.filter(item => item.shiftId !== saved.shiftId).concat(saved);
      cashCloseForm.dataset.dirty = "false";
      toast("Caja de cierre guardada para el turno actual.");
    }catch(err){
      console.error("No se pudo guardar la caja de cierre:", err);
      toast("No se pudo guardar la caja de cierre. " + err.message);
    }finally{
      isSavingCashClose = false;
      renderCashClose();
    }
  });

  function handleCloudChange(){
    renderCashClose();
    renderHistory();
    if(window.VV.isCloudReady() && (!unsubscribeCashClose || !unsubscribeManualPayments)) start();
  }

  window.addEventListener("vv:cloud-sync", handleCloudChange);
  window.addEventListener("vv:cloud-status", handleCloudChange);
  window.addEventListener("pagehide", dispose);

  function dispose(){
    if(unsubscribeManualPayments){
      unsubscribeManualPayments();
      unsubscribeManualPayments = null;
    }
    if(unsubscribeCashClose){
      unsubscribeCashClose();
      unsubscribeCashClose = null;
    }
    manualPaymentsSubscriptionReady = false;
    cashCloseSubscriptionReady = false;
  }

  function start(){
    if(unsubscribeCashClose && unsubscribeManualPayments) return true;
    dispose();
    cashCloseSyncError = null;
    manualPaymentsSyncError = null;
    if(!window.VV.isCloudReady()){
      renderCashClose();
      return false;
    }
    try{
      unsubscribeManualPayments = window.VV.subscribeManualPayments(data => {
        methods = data.methods;
        entries = data.entries;
        manualPaymentsSubscriptionReady = true;
        manualPaymentsSyncError = null;
        renderHistory();
      }, err => {
        if(unsubscribeManualPayments){
          unsubscribeManualPayments();
          unsubscribeManualPayments = null;
        }
        manualPaymentsSubscriptionReady = false;
        manualPaymentsSyncError = err;
        console.error("Error en el historial manual:", err);
        renderHistory();
      });
      unsubscribeCashClose = window.VV.subscribeCashCloseEntries(data => {
        cashCloseEntries = data;
        cashCloseSubscriptionReady = true;
        cashCloseSyncError = null;
        renderCashClose();
      }, err => {
        if(unsubscribeCashClose){
          unsubscribeCashClose();
          unsubscribeCashClose = null;
        }
        cashCloseSubscriptionReady = false;
        cashCloseSyncError = err;
        console.error("Error en los cierres de caja:", err);
        renderCashClose();
      });
      renderHistory();
      renderCashClose();
      return true;
    }catch(err){
      dispose();
      cashCloseSyncError = err;
      manualPaymentsSyncError = err;
      console.error("No se pudieron iniciar los listeners de registros y caja de cierre:", err);
      renderCashClose();
      renderHistory();
      return false;
    }
  }

  window.VVManualPayments = { start, dispose };
  renderCashClose();
  renderHistory();
  shiftFilter.addEventListener("change", renderHistory);
  methodFilter.addEventListener("change", renderHistory);
})();
