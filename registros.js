(function(){
  "use strict";

  const methodsBody = document.querySelector("#manualMethodsTable tbody");
  const entriesBody = document.querySelector("#manualEntriesTable tbody");
  const totalsBody = document.querySelector("#manualTotalsTable tbody");
  const methodSelect = document.getElementById("manualEntryMethod");
  const methodFilter = document.getElementById("manualMethodFilter");
  const shiftFilter = document.getElementById("manualShiftFilter");
  let methods = [];
  let entries = [];
  let unsubscribe = null;
  let subscribed = false;
  let selectedShiftId = "";
  let lastOpenShiftId = "";
  let isAddingMethod = false;
  let isRegisteringEntry = false;
  let toastTimer = null;

  const money = amount => window.VV.CRC(Number(amount) || 0);

  function displayDate(dateString){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || ""))) return "—";
    const [year, month, day] = dateString.split("-").map(Number);
    return new Date(year, month - 1, day, 12).toLocaleDateString("es-CR");
  }

  function displayDateTime(timestamp){
    const value = Number(timestamp);
    return Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleString("es-CR", { dateStyle: "short", timeStyle: "short" })
      : "—";
  }

  function displayTime(timestamp){
    const value = Number(timestamp);
    return Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      : "—";
  }

  function toast(message){
    const element = document.getElementById("toast");
    element.textContent = message;
    element.classList.add("toast--show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove("toast--show"), 4000);
  }

  function setStatus(message, state, error){
    const container = document.getElementById("manualPageStatus");
    container.dataset.state = state;
    document.getElementById("manualPageStatusText").textContent =
      error ? message + " " + (error.message || String(error)) : message;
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

  function renderShiftInfo(){
    const open = window.VV.getOpenDay();
    const openShiftDate = document.getElementById("openShiftDate");
    const openShiftTime = document.getElementById("openShiftTime");
    const openShiftId = document.getElementById("openShiftId");
    const shiftConfirmed = open && open.id && open.id !== "loading" && Number(open.openedAt) > 0;
    openShiftDate.textContent = shiftConfirmed ? displayDate(open.businessDate) : "No confirmado";
    openShiftTime.textContent = shiftConfirmed ? displayDateTime(open.openedAt) : "—";
    openShiftId.textContent = shiftConfirmed ? open.id : "—";
    document.getElementById("btnSaveManualEntry").disabled =
      !shiftConfirmed || !subscribed || !window.VV.isCloudReady()
      || !methods.some(method => method.active === true) || isRegisteringEntry;

    if(open && open.id && open.id !== "loading" && open.id !== lastOpenShiftId){
      selectedShiftId = open.id;
      lastOpenShiftId = open.id;
    }
  }

  function renderShiftFilter(){
    const choices = currentShiftChoices();
    const existing = choices.some(choice => choice.id === selectedShiftId);
    if(!existing) selectedShiftId = choices.length ? choices[0].id : "";
    shiftFilter.replaceChildren();
    if(!choices.length){
      addOption(shiftFilter, "", subscribed ? "No hay turnos disponibles" : "Esperando Firestore…");
      shiftFilter.disabled = true;
      return;
    }
    shiftFilter.disabled = false;
    choices.forEach(shift => {
      const state = shift.isOpen ? "Turno actual" : "Turno anterior";
      const label = `${state} · ${displayDate(shift.businessDate)} · ${displayTime(shift.openedAt)}`;
      addOption(shiftFilter, shift.id, label);
    });
    shiftFilter.value = selectedShiftId;
  }

  function renderMethodSelectors(){
    const activeMethods = methods.filter(method => method.active === true)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "es"));
    const selectedEntryMethod = methodSelect.value;
    methodSelect.replaceChildren();
    addOption(methodSelect, "", "Selecciona un método");
    activeMethods.forEach(method => addOption(methodSelect, method.id, method.name));
    if(activeMethods.some(method => method.id === selectedEntryMethod)){
      methodSelect.value = selectedEntryMethod;
    }
    methodSelect.disabled = activeMethods.length === 0 || !subscribed || !window.VV.isCloudReady();
    document.getElementById("manualEntryHint").textContent = activeMethods.length
      ? "El registro quedará asociado al turno que aparece arriba."
      : "Agrega y activa al menos un método para registrar montos.";

    const selectedFilterMethod = methodFilter.value;
    const knownMethods = new Map(methods.map(method => [method.id, method.name]));
    entries.forEach(entry => {
      if(entry.methodId && !knownMethods.has(entry.methodId)){
        knownMethods.set(entry.methodId, entry.methodName || "Método anterior");
      }
    });
    methodFilter.replaceChildren();
    addOption(methodFilter, "", "Todos los métodos");
    Array.from(knownMethods.entries())
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "es"))
      .forEach(([id, name]) => addOption(methodFilter, id, name));
    if(knownMethods.has(selectedFilterMethod)) methodFilter.value = selectedFilterMethod;
  }

  function renderMethods(){
    methodsBody.replaceChildren();
    const ordered = [...methods].sort((a, b) =>
      Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name), "es"));
    ordered.forEach(method => {
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      nameCell.textContent = String(method.name || "Método sin nombre");
      row.appendChild(nameCell);

      const stateCell = document.createElement("td");
      stateCell.textContent = method.active ? "Activo" : "Inactivo";
      if(!method.active) stateCell.className = "manual-method-state--inactive";
      row.appendChild(stateCell);

      const actions = document.createElement("td");
      actions.className = "manual-method-actions";
      const renameButton = document.createElement("button");
      renameButton.type = "button";
      renameButton.textContent = "Renombrar";
      renameButton.disabled = !subscribed || !window.VV.isCloudReady();
      renameButton.addEventListener("click", async () => {
        const name = window.prompt("Nuevo nombre del método:", String(method.name || ""));
        if(name === null) return;
        if(methods.some(item => item.id !== method.id
          && String(item.name).trim().toLocaleLowerCase("es-CR") === name.trim().toLocaleLowerCase("es-CR"))){
          toast("Ya existe un método con ese nombre.");
          return;
        }
        try{
          await window.VV.renameManualPaymentMethod(method.id, name);
          toast("Nombre del método actualizado.");
        }catch(err){
          console.error("No se pudo renombrar el método:", err);
          toast("No se pudo renombrar el método. " + err.message);
        }
      });
      actions.appendChild(renameButton);

      const activeButton = document.createElement("button");
      activeButton.type = "button";
      activeButton.className = method.active ? "manual-method-deactivate" : "";
      activeButton.textContent = method.active ? "Desactivar" : "Activar";
      activeButton.disabled = !subscribed || !window.VV.isCloudReady();
      activeButton.addEventListener("click", async () => {
        if(method.active && !window.confirm(
          "¿Desactivar este método? El historial de registros que ya lo usa se conservará."
        )) return;
        try{
          await window.VV.setManualPaymentMethodActive(method.id, !method.active);
          toast(method.active ? "Método desactivado; su historial se conserva." : "Método activado.");
        }catch(err){
          console.error("No se pudo cambiar el estado del método:", err);
          toast("No se pudo actualizar el método. " + err.message);
        }
      });
      actions.appendChild(activeButton);
      row.appendChild(actions);
      methodsBody.appendChild(row);
    });
    const empty = document.getElementById("emptyManualMethods");
    empty.style.display = ordered.length ? "none" : "block";
    document.getElementById("btnAddMethod").disabled =
      !subscribed || !window.VV.isCloudReady() || isAddingMethod;
  }

  function renderRecords(){
    const shiftId = shiftFilter.value || selectedShiftId;
    const methodId = methodFilter.value;
    const selectedEntries = entries.filter(entry => entry.shiftId === shiftId
      && (!methodId || entry.methodId === methodId))
      .sort((a, b) => Number(b.recordedAt) - Number(a.recordedAt));
    const methodTotals = new Map();
    selectedEntries.forEach(entry => {
      const current = methodTotals.get(entry.methodId) || {
        name: String(entry.methodName || "Método anterior"),
        count: 0,
        amount: 0
      };
      current.count += 1;
      current.amount += Number(entry.amount) || 0;
      methodTotals.set(entry.methodId, current);
    });

    const configuredNames = new Map(methods.map(method => [method.id, method.name]));
    selectedEntries.forEach(entry => {
      if(!methodTotals.has(entry.methodId)){
        methodTotals.set(entry.methodId, {
          name: String(entry.methodName || configuredNames.get(entry.methodId) || "Método anterior"),
          count: 0,
          amount: 0
        });
      }
    });
    totalsBody.replaceChildren();
    Array.from(methodTotals.values())
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "es"))
      .forEach(total => {
        const row = document.createElement("tr");
        [total.name, String(total.count), money(total.amount)].forEach((value, index) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          if(index > 0) cell.className = "num";
          row.appendChild(cell);
        });
        totalsBody.appendChild(row);
      });
    document.getElementById("emptyManualTotals").style.display = methodTotals.size ? "none" : "block";

    entriesBody.replaceChildren();
    selectedEntries.forEach(entry => {
      const row = document.createElement("tr");
      const values = [
        displayDate(entry.shiftBusinessDate),
        displayTime(entry.shiftOpenedAt),
        displayDateTime(entry.recordedAt),
        String(entry.methodName || configuredNames.get(entry.methodId) || "Método anterior"),
        money(entry.amount),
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

  function render(){
    renderShiftInfo();
    renderShiftFilter();
    renderMethodSelectors();
    renderMethods();
    renderRecords();
  }

  document.getElementById("manualMethodForm").addEventListener("submit", async event => {
    event.preventDefault();
    if(isAddingMethod) return;
    const input = document.getElementById("manualMethodName");
    const name = input.value.trim();
    if(methods.some(method => String(method.name).trim().toLocaleLowerCase("es-CR")
      === name.toLocaleLowerCase("es-CR"))){
      toast("Ya existe un método con ese nombre.");
      return;
    }
    const button = document.getElementById("btnAddMethod");
    isAddingMethod = true;
    button.disabled = true;
    try{
      await window.VV.addManualPaymentMethod(name);
      input.value = "";
      toast("Método agregado.");
    }catch(err){
      console.error("No se pudo agregar el método:", err);
      toast("No se pudo agregar el método. " + err.message);
    }finally{
      isAddingMethod = false;
      renderMethods();
    }
  });

  document.getElementById("manualEntryForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = document.getElementById("btnSaveManualEntry");
    if(button.disabled || isRegisteringEntry) return;
    const amount = Number(document.getElementById("manualEntryAmount").value);
    if(!Number.isSafeInteger(amount) || amount <= 0){
      toast("El monto debe ser un entero mayor que cero.");
      return;
    }
    if(!methodSelect.value){
      toast("Selecciona un método de pago activo.");
      return;
    }
    const shift = window.VV.getOpenDay();
    isRegisteringEntry = true;
    button.disabled = true;
    try{
      await window.VV.registerManualPaymentEntry({
        methodId: methodSelect.value,
        amount,
        description: document.getElementById("manualEntryDescription").value,
        expectedShiftId: shift.id
      });
      event.target.reset();
      toast("Registro guardado en el turno abierto.");
    }catch(err){
      console.error("No se pudo guardar el registro manual:", err);
      toast("No se pudo guardar el registro. " + err.message);
    }finally{
      isRegisteringEntry = false;
      render();
    }
  });

  shiftFilter.addEventListener("change", () => {
    selectedShiftId = shiftFilter.value;
    renderRecords();
  });
  methodFilter.addEventListener("change", renderRecords);
  function handleCloudChange(){
    render();
    if(window.VV.isCloudReady() && !unsubscribe) start();
  }
  window.addEventListener("vv:cloud-sync", handleCloudChange);
  window.addEventListener("vv:cloud-status", handleCloudChange);
  window.addEventListener("pagehide", dispose);

  function dispose(){
    if(unsubscribe){
      unsubscribe();
      unsubscribe = null;
    }
    subscribed = false;
  }

  function start(){
    if(unsubscribe) return true;
    if(!window.VV.isCloudReady()){
      setStatus("Firestore no está listo. No se guardarán registros hasta conectar.", "error");
      render();
      return false;
    }
    try{
      unsubscribe = window.VV.subscribeManualPayments(data => {
        methods = data.methods;
        entries = data.entries;
        subscribed = true;
        setStatus("Registros y métodos sincronizados en tiempo real con Firestore.", "loaded");
        render();
      }, err => {
        if(unsubscribe){
          unsubscribe();
          unsubscribe = null;
        }
        subscribed = false;
        setStatus("No se pudieron leer los registros en Firestore.", "error", err);
        console.error("Error en el historial manual:", err);
        render();
      });
      setStatus("Conectando el catálogo y el historial con Firestore…", "connecting");
      render();
      return true;
    }catch(err){
      subscribed = false;
      setStatus("No se pudieron iniciar los listeners de Firestore.", "error", err);
      console.error("No se pudo iniciar el módulo de registros manuales:", err);
      render();
      return false;
    }
  }

  window.VVManualPayments = { start, dispose };
  render();
})();
