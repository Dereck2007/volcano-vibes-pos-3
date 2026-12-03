(function(){
  "use strict";

  const cashCloseForm = document.getElementById("cashCloseForm");
  const entriesBody = document.querySelector("#manualEntriesTable tbody");
  const totalsBody = document.querySelector("#manualTotalsTable tbody");
  const methodFilter = document.getElementById("manualMethodFilter");
  const shiftFilter = document.getElementById("manualShiftFilter");
  const closedCashCloseForm = document.getElementById("closedCashCloseForm");
  const btnEditClosedCashClose = document.getElementById("btnEditClosedCashClose");
  const btnSaveClosedCashClose = document.getElementById("btnSaveClosedCashClose");
  const btnRemoveClosedCashClose = document.getElementById("btnRemoveClosedCashClose");
  const btnClearOpenCashClose = document.getElementById("btnClearOpenCashClose");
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
  let editingClosedShiftId = "";
  let isSavingCashClose = false;
  let isClearingCashClose = false;
  let isCorrectingCashClose = false;
  let isClosingShift = false;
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

  function getSavedCashCloseAmounts(selectedShiftId){
    const closure = window.VV.loadClosures().find(item => item.dayId === selectedShiftId);
    const saved = cashCloseEntries.find(item => item.shiftId === selectedShiftId);
    return closure && closure.cashClose && closure.cashClose.amounts
      || saved && saved.amounts;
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
      shiftFilter.disabled = isCorrectingCashClose;
      choices.forEach(shift => {
        const label = `${shift.isOpen ? "Turno actual" : "Turno anterior"} · ${displayDate(shift.businessDate)} · ${displayTime(shift.openedAt)}`;
        addOption(shiftFilter, shift.id, label);
      });
      shiftFilter.value = selectedShiftId;
    }
    if(editingClosedShiftId && editingClosedShiftId !== selectedShiftId){
      closeClosedCashCloseEditor();
    }
    const selectedShift = choices.find(shift => shift.id === selectedShiftId);
    const selectedClosure = window.VV.loadClosures().find(closure => closure.dayId === selectedShiftId);
    const canCorrectClosedShift = !!selectedShift && !selectedShift.isOpen && !!selectedClosure;
    btnEditClosedCashClose.disabled = !canCorrectClosedShift
      || !cashCloseSubscriptionReady || !window.VV.isCloudReady() || isCorrectingCashClose;
    closedCashCloseForm.hidden = !editingClosedShiftId || editingClosedShiftId !== selectedShiftId;
    btnSaveClosedCashClose.disabled = isCorrectingCashClose
      || !editingClosedShiftId || !window.VV.isCloudReady();
    const existingClosedAmounts = editingClosedShiftId
      ? getSavedCashCloseAmounts(editingClosedShiftId) : null;
    btnRemoveClosedCashClose.hidden = !existingClosedAmounts;
    btnRemoveClosedCashClose.disabled = isCorrectingCashClose
      || !cashCloseSubscriptionReady || !window.VV.isCloudReady();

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

    const savedCashClose = getSavedCashCloseAmounts(selectedShiftId);
    if(savedCashClose && typeof savedCashClose === "object"){
      [
        ["Caja de cierre · Efectivo", savedCashClose.cash],
        ["Caja de cierre · Tarjeta", savedCashClose.card],
        ["Caja de cierre · SINPE", savedCashClose.sinpe]
      ].forEach(([name, amount]) => {
        const row = document.createElement("tr");
        [name, "—", window.VV.CRC(Number(amount) || 0)].forEach((value, index) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          if(index > 0) cell.className = "num money";
          row.appendChild(cell);
        });
        totalsBody.appendChild(row);
      });
    }
    document.getElementById("emptyManualTotals").style.display =
      totals.size || savedCashClose ? "none" : "block";
    const cashCloseStatus = document.getElementById("cashCloseShiftStatus");
    cashCloseStatus.hidden = !cashCloseSyncError;
    cashCloseStatus.textContent = cashCloseSyncError
      ? "No se pudo sincronizar la caja de cierre: "
        + (cashCloseSyncError.message || String(cashCloseSyncError))
      : "";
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
    const sales = shiftConfirmed ? window.VV.getOpenDaySales() : [];
    const salesAmounts = shiftConfirmed ? window.VV.getSalesPaymentTotals(sales) : null;
    const latestSaleAt = sales.reduce((latest, sale) => {
      const timestamp = Number(sale.ts) || Date.parse(sale.createdAt) || 0;
      return Math.max(latest, timestamp);
    }, 0);
    const savedAfterLatestSale = !!savedAmounts
      && (!latestSaleAt || Number(saved.savedAt) >= latestSaleAt);
    const amountsToDisplay = savedAfterLatestSale ? savedAmounts : salesAmounts;
    const canCloseTurn = cashCloseForm.dataset.dirty !== "true" && savedAfterLatestSale;
    if(cashCloseForm.dataset.dirty !== "true"){
      document.getElementById("cashCloseCash").value = amountsToDisplay ? String(amountsToDisplay.cash) : "";
      document.getElementById("cashCloseCard").value = amountsToDisplay ? String(amountsToDisplay.card) : "";
      document.getElementById("cashCloseSinpe").value = amountsToDisplay ? String(amountsToDisplay.sinpe) : "";
    }

    const actionsDisabled = !shiftConfirmed || !cashCloseSubscriptionReady
      || !window.VV.isCloudReady() || isSavingCashClose || isClearingCashClose || isClosingShift;
    document.getElementById("btnSaveCashClose").disabled = actionsDisabled;
    document.getElementById("btnCierreDia").disabled = actionsDisabled || !canCloseTurn;
    btnClearOpenCashClose.hidden = !savedAmounts;
    btnClearOpenCashClose.disabled = actionsDisabled || !savedAmounts;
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
    }else if(isClearingCashClose){
      status.textContent = "Quitando los importes de caja guardados para este turno…";
    }else if(isClosingShift){
      status.textContent = "Cerrando el turno…";
    }else if(cashCloseForm.dataset.dirty === "true"){
      status.textContent = saved
        ? "Hay cambios sin guardar. Guarda la caja actualizada antes de cerrar el turno."
        : "Guarda estos importes antes de cerrar el turno; no se guardan automáticamente.";
    }else if(saved && savedAmounts){
      status.textContent = savedAfterLatestSale
        ? "Guardado manualmente " + displayDateTime(saved.savedAt)
          + ". La hora oficial será la del cierre del turno."
        : "Hay ventas posteriores al último guardado. Guarda los totales actuales antes de cerrar el turno.";
    }else{
      status.textContent = "La caja aún no está guardada. Guarda los montos antes de cerrar el turno.";
    }
  }

  cashCloseForm.querySelectorAll("input").forEach(input => {
    input.addEventListener("input", () => {
      cashCloseForm.dataset.dirty = "true";
      renderCashClose();
    });
  });

  function readCashCloseAmounts(inputIds = ["cashCloseCash", "cashCloseCard", "cashCloseSinpe"]){
    const values = inputIds.map(id => document.getElementById(id).value.trim());
    if(values.some(value => value === "")){
      throw new TypeError("Ingresa un monto para efectivo, tarjeta y SINPE.");
    }
    const amounts = {
      cash: Number(values[0]),
      card: Number(values[1]),
      sinpe: Number(values[2])
    };
    if(Object.values(amounts).some(amount => !Number.isSafeInteger(amount) || amount < 0)){
      throw new TypeError("Los tres montos deben ser enteros iguales o mayores que cero.");
    }
    return amounts;
  }

  function closeClosedCashCloseEditor(){
    editingClosedShiftId = "";
    closedCashCloseForm.reset();
    closedCashCloseForm.hidden = true;
    document.getElementById("closedCashCloseShiftLabel").textContent = "";
  }

  btnEditClosedCashClose.addEventListener("click", () => {
    const shiftId = shiftFilter.value;
    const closure = window.VV.loadClosures().find(item => item.dayId === shiftId);
    if(!closure || shiftId === window.VV.getOpenDay().id){
      toast("Selecciona un turno cerrado para corregir su caja.");
      return;
    }
    editingClosedShiftId = shiftId;
    const amounts = getSavedCashCloseAmounts(shiftId);
    document.getElementById("closedCashCloseCash").value =
      amounts ? String(amounts.cash) : "";
    document.getElementById("closedCashCloseCard").value =
      amounts ? String(amounts.card) : "";
    document.getElementById("closedCashCloseSinpe").value =
      amounts ? String(amounts.sinpe) : "";
    document.getElementById("closedCashCloseShiftLabel").textContent =
      `Corrección de caja · turno del ${displayDate(closure.businessDate)} · cerrado ${displayDateTime(closure.closedAt)}`;
    closedCashCloseForm.hidden = false;
    renderHistory();
  });

  document.getElementById("btnCancelClosedCashClose").addEventListener("click", () => {
    closeClosedCashCloseEditor();
    renderHistory();
  });

  closedCashCloseForm.addEventListener("submit", async event => {
    event.preventDefault();
    if(isCorrectingCashClose || btnSaveClosedCashClose.disabled) return;
    let amounts;
    try{
      amounts = readCashCloseAmounts([
        "closedCashCloseCash", "closedCashCloseCard", "closedCashCloseSinpe"
      ]);
    }catch(err){
      toast(err.message);
      return;
    }
    const shiftId = editingClosedShiftId;
    if(!shiftId || shiftId !== shiftFilter.value){
      toast("El turno seleccionado cambió. Selecciónalo de nuevo antes de corregir.");
      closeClosedCashCloseEditor();
      renderHistory();
      return;
    }
    isCorrectingCashClose = true;
    renderHistory();
    try{
      const saved = await window.VV.updateClosedCashCloseAmounts({
        expectedShiftId: shiftId,
        amounts
      });
      cashCloseEntries = cashCloseEntries.filter(item => item.shiftId !== saved.shiftId).concat(saved);
      closeClosedCashCloseEditor();
      renderHistory();
      toast("Caja de cierre corregida para el turno seleccionado. Las ventas no cambiaron.");
    }catch(err){
      console.error("No se pudo corregir la caja del turno cerrado:", err);
      toast("No se pudo corregir la caja. " + (err.message || "Inténtalo de nuevo."));
    }finally{
      isCorrectingCashClose = false;
      renderHistory();
    }
  });

  btnRemoveClosedCashClose.addEventListener("click", async () => {
    if(isCorrectingCashClose || btnRemoveClosedCashClose.disabled || !editingClosedShiftId) return;
    const shiftId = editingClosedShiftId;
    if(shiftId !== shiftFilter.value){
      toast("El turno seleccionado cambió. Selecciónalo de nuevo antes de quitar la caja.");
      closeClosedCashCloseEditor();
      renderHistory();
      return;
    }
    if(!window.confirm("¿Quitar solo los importes de caja guardados para este turno? Las ventas y el cierre del turno se conservarán.")) return;
    isCorrectingCashClose = true;
    renderHistory();
    try{
      await window.VV.removeClosedCashCloseAmounts({ expectedShiftId: shiftId });
      cashCloseEntries = cashCloseEntries.filter(item => item.shiftId !== shiftId);
      closeClosedCashCloseEditor();
      renderHistory();
      toast("Se quitaron los importes de caja. Las ventas y el cierre del turno se conservaron.");
    }catch(err){
      console.error("No se pudieron quitar los importes de caja:", err);
      toast("No se pudieron quitar los importes. " + (err.message || "Inténtalo de nuevo."));
    }finally{
      isCorrectingCashClose = false;
      renderHistory();
    }
  });

  cashCloseForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = document.getElementById("btnSaveCashClose");
    if(isSavingCashClose || button.disabled) return;
    let amounts;
    try{
      amounts = readCashCloseAmounts();
    }catch(err){
      toast(err.message);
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
      renderHistory();
      toast("Caja de cierre guardada para el turno actual.");
    }catch(err){
      console.error("No se pudo guardar la caja de cierre:", err);
      toast("No se pudo guardar la caja de cierre. " + err.message);
    }finally{
      isSavingCashClose = false;
      renderCashClose();
    }
  });

  btnClearOpenCashClose.addEventListener("click", async () => {
    if(isClearingCashClose || btnClearOpenCashClose.disabled) return;
    const shift = window.VV.getOpenDay();
    if(!shift.id || shift.id !== activeCashCloseShiftId){
      toast("El turno cambió. Actualiza la pantalla antes de quitar la caja.");
      return;
    }
    const unsavedMessage = cashCloseForm.dataset.dirty === "true"
      ? " También se descartarán los cambios que aún no guardaste."
      : "";
    if(!window.confirm("¿Quitar solo los importes guardados de caja de este turno abierto? Las ventas no cambiarán."
      + unsavedMessage)) return;
    isClearingCashClose = true;
    renderCashClose();
    try{
      await window.VV.removeOpenCashCloseAmounts({ expectedShiftId: shift.id });
      cashCloseEntries = cashCloseEntries.filter(item => item.shiftId !== shift.id);
      cashCloseForm.dataset.dirty = "false";
      renderCashClose();
      toast("Se quitaron los importes de caja guardados. Las ventas se conservaron.");
    }catch(err){
      console.error("No se pudieron quitar los importes de caja del turno actual:", err);
      toast("No se pudieron quitar los importes. " + (err.message || "Inténtalo de nuevo."));
    }finally{
      isClearingCashClose = false;
      renderCashClose();
    }
  });

  document.getElementById("btnCierreDia").addEventListener("click", async () => {
    const button = document.getElementById("btnCierreDia");
    if(isClosingShift || button.disabled) return;
    const shift = window.VV.getOpenDay();
    if(!window.confirm("La caja de cierre ya está guardada para este turno. ¿Cerrar turno? Las ventas y los importes de caja quedarán asociados a este turno.")) return;
    isClosingShift = true;
    renderCashClose();
    try{
      await window.VV.closeOpenDay(shift.id);
      toast("Turno cerrado correctamente.");
    }catch(err){
      console.error("No se pudo completar el cierre del turno:", err);
      toast("No se pudo cerrar el turno. " + (err.message || "Revisa la conexión e inténtalo de nuevo."));
    }finally{
      isClosingShift = false;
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
        renderHistory();
      }, err => {
        if(unsubscribeCashClose){
          unsubscribeCashClose();
          unsubscribeCashClose = null;
        }
        cashCloseSubscriptionReady = false;
        cashCloseSyncError = err;
        console.error("Error en los cierres de caja:", err);
        renderCashClose();
        renderHistory();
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
