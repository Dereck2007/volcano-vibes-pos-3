(function(){
  "use strict";
  const {
    NEGOCIO, CATEGORIES, CRC, escapeHtml, registerSale, getProducts,
    getOpenOrders, saveOpenOrder, deleteOpenOrder
  } = window.VV;

  let activeCat = "todos";
  let activeOrderId = null;
  let activeOrderDirty = false;
  let orderSaveQueue = Promise.resolve();
  let pendingOrderSaveCount = 0;
  let cart = []; // { id, name, price, qty }

  /* ---------- Categorías ---------- */
  const catTabs = document.getElementById("catTabs");
  CATEGORIES.forEach(c => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab" + (c.id === "todos" ? " tab--active" : "");
    btn.textContent = c.label;
    btn.dataset.cat = c.id;
    btn.addEventListener("click", () => {
      activeCat = c.id;
      [...catTabs.children].forEach(b => b.classList.toggle("tab--active", b === btn));
      renderGrid();
    });
    catTabs.appendChild(btn);
  });

  /* ---------- Grid de productos ---------- */
  const productGrid = document.getElementById("productGrid");
  function renderGrid(){
    productGrid.innerHTML = "";
    const products = getProducts();
    const list = activeCat === "todos" ? products : products.filter(p => p.cat === activeCat);
    list.forEach(p => {
      const card = document.createElement("article");
      card.className = "product-card";
      const priceText = p.displayPrice || CRC(p.price);
      card.innerHTML = `
        <div class="product-card__body">
          <h3>${escapeHtml(p.name)}</h3>
          <p>${escapeHtml(p.desc)}</p>
        </div>
        <div class="product-card__foot">
          <span class="product-card__price">${escapeHtml(priceText)}</span>
          <button type="button" class="product-card__add" aria-label="Agregar ${escapeHtml(p.name)}">+</button>
        </div>`;
      card.querySelector(".product-card__add").addEventListener("click", () => addToCart(p));
      productGrid.appendChild(card);
    });
  }
  renderGrid();

  /* ---------- Carrito ---------- */
  const cartList = document.getElementById("cartList");
  const emptyCart = document.getElementById("emptyCart");
  const openOrdersList = document.getElementById("openOrdersList");
  const emptyOpenOrders = document.getElementById("emptyOpenOrders");
  const currentOrderLabel = document.getElementById("currentOrderLabel");

  function renderOpenOrders(){
    const orders = getOpenOrders();
    openOrdersList.replaceChildren();
    emptyOpenOrders.hidden = orders.length > 0;
    orders.forEach(order => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pos-order-button"
        + (order.id === activeOrderId ? " pos-order-button--active" : "");
      const label = document.createElement("span");
      label.className = "pos-order-button__label";
      label.textContent = order.label;
      const quantity = order.items.reduce((sum, item) => sum + item.qty, 0);
      const total = order.items.reduce((sum, item) => sum + item.price * item.qty, 0);
      const summary = document.createElement("span");
      summary.className = "pos-order-button__summary";
      summary.textContent = quantity + " producto(s) · " + CRC(total);
      button.append(label, summary);
      button.addEventListener("click", () => selectOrder(order.id));
      openOrdersList.appendChild(button);
    });
  }

  function enqueueOrderSave(){
    if(!activeOrderId) return Promise.resolve();
    const currentOrder = getOpenOrders().find(order => order.id === activeOrderId);
    if(!currentOrder){
      const error = new Error("La orden ya no está abierta. Selecciónala nuevamente.");
      const failedSave = Promise.reject(error);
      orderSaveQueue = failedSave;
      failedSave.catch(err => toast(err.message));
      return failedSave;
    }
    const snapshot = {
      ...currentOrder,
      items: cart.map(item => ({ ...item }))
    };
    activeOrderDirty = true;
    pendingOrderSaveCount += 1;
    const save = orderSaveQueue.catch(() => {}).then(() => saveOpenOrder(snapshot))
      .finally(() => { pendingOrderSaveCount -= 1; });
    orderSaveQueue = save;
    save.then(() => {
      if(activeOrderId === snapshot.id
        && JSON.stringify(cart) === JSON.stringify(snapshot.items)){
        activeOrderDirty = false;
      }
      renderOpenOrders();
    }).catch(err => {
      toast("No se pudo guardar la orden. " + (err.message || "Inténtalo de nuevo."));
    });
    return save;
  }

  async function flushOrderSaves(){
    await orderSaveQueue;
  }

  async function createOrder(label){
    await flushOrderSaves();
    const savedOrder = await saveOpenOrder({ label, items: [] });
    activeOrderId = savedOrder.id;
    activeOrderDirty = false;
    cart = savedOrder.items.map(item => ({ ...item }));
    renderCart();
    renderOpenOrders();
  }

  async function startNewOrder(){
    const label = window.prompt("Ingresa el número de mesa o el nombre del cliente.");
    if(label === null) return;
    try{
      await createOrder(label);
    }catch(err){
      toast(err.message || "No se pudo crear la orden.");
    }
  }

  async function selectOrder(orderId){
    if(orderId === activeOrderId) return;
    try{
      await flushOrderSaves();
      const order = getOpenOrders().find(item => item.id === orderId);
      if(!order){
        throw new Error("La orden ya no está disponible. Actualiza la pantalla.");
      }
      activeOrderId = order.id;
      activeOrderDirty = false;
      cart = order.items.map(item => ({ ...item }));
      renderCart();
      renderOpenOrders();
    }catch(err){
      toast("No se pudo cambiar de orden. " + (err.message || "Inténtalo de nuevo."));
    }
  }

  function addToCart(p){
    if(!activeOrderId){
      const label = window.prompt("Ingresa el número de mesa o el nombre del cliente para iniciar la orden.");
      if(label === null) return;
      createOrder(label).then(() => addProductToCart(p)).catch(err => {
        toast(err.message || "No se pudo crear la orden.");
      });
      return;
    }
    addProductToCart(p);
  }

  function addProductToCart(p){
    const existing = cart.find(i => i.id === p.id);
    if(existing){ existing.qty += 1; }
    else{ cart.push({ id: p.id, name: p.name, price: p.price, qty: 1 }); }
    renderCart();
    enqueueOrderSave();
  }
  function changeQty(id, delta){
    const item = cart.find(i => i.id === id);
    if(!item) return;
    item.qty += delta;
    if(item.qty <= 0){ cart = cart.filter(i => i.id !== id); }
    renderCart();
    enqueueOrderSave();
  }
  function removeItem(id){
    cart = cart.filter(i => i.id !== id);
    renderCart();
    enqueueOrderSave();
  }

  /* Sin IVA: el subtotal es igual al total y no se calcula ningún impuesto. */
  function totals(){
    const total = cart.reduce((s,i) => s + i.price * i.qty, 0);
    return { subtotal: total, iva: 0, total };
  }

  function renderCart(){
    cartList.innerHTML = "";
    emptyCart.style.display = cart.length ? "none" : "block";
    cart.forEach(item => {
      const row = document.createElement("div");
      row.className = "cart-row";
      row.innerHTML = `
        <div class="cart-row__info">
          <span class="cart-row__name">${escapeHtml(item.name)}</span>
          <span class="cart-row__unit">${CRC(item.price)} c/u</span>
        </div>
        <div class="cart-row__qty">
          <button type="button" data-act="minus">&minus;</button>
          <span>${item.qty}</span>
          <button type="button" data-act="plus">+</button>
        </div>
        <div class="cart-row__total">${CRC(item.price * item.qty)}</div>
        <button type="button" class="cart-row__del" aria-label="Quitar">&times;</button>`;
      row.querySelector('[data-act="minus"]').addEventListener("click", () => changeQty(item.id, -1));
      row.querySelector('[data-act="plus"]').addEventListener("click", () => changeQty(item.id, 1));
      row.querySelector(".cart-row__del").addEventListener("click", () => removeItem(item.id));
      cartList.appendChild(row);
    });
    document.getElementById("sumTotal").textContent = CRC(totals().total);
    const activeOrder = getOpenOrders().find(order => order.id === activeOrderId);
    currentOrderLabel.textContent = activeOrder ? activeOrder.label : "Sin orden seleccionada";
    document.getElementById("btnCancelarOrden").disabled = !activeOrderId;
    document.getElementById("btnCobrar").disabled = !activeOrder || cart.length === 0;
  }

  document.getElementById("btnNuevaOrden").addEventListener("click", startNewOrder);
  document.getElementById("btnCancelarOrden").addEventListener("click", async () => {
    const activeOrder = getOpenOrders().find(order => order.id === activeOrderId);
    if(!activeOrderId) return;
    const label = activeOrder ? activeOrder.label : "la orden seleccionada";
    if(!window.confirm("¿Cancelar " + label + "? Se eliminarán sus productos.")) return;
    try{
      if(activeOrder) await flushOrderSaves();
      await deleteOpenOrder(activeOrderId);
      activeOrderId = null;
      activeOrderDirty = false;
      cart = [];
      renderCart();
      renderOpenOrders();
    }catch(err){
      toast("No se pudo cancelar la orden. " + (err.message || "Inténtalo de nuevo."));
    }
  });

  /* ---------- Modal de cobro ---------- */
  const payOverlay = document.getElementById("payOverlay");
  const modalTotal = document.getElementById("modalTotal");
  const payMethodSelection = document.getElementById("payMethodSelection");
  const paySplitSelection = document.getElementById("paySplitSelection");
  const splitAmountInputs = {
    cash: document.getElementById("splitCashAmount"),
    card: document.getElementById("splitCardAmount"),
    sinpe: document.getElementById("splitSinpeAmount")
  };
  const splitStatus = document.getElementById("splitPaymentStatus");

  document.getElementById("btnCobrar").addEventListener("click", () => {
    if(cart.length === 0){ toast("Agrega al menos un producto a la orden."); return; }
    modalTotal.textContent = CRC(totals().total);
    payMethodSelection.hidden = false;
    paySplitSelection.hidden = true;
    Object.values(splitAmountInputs).forEach(input => { input.value = ""; });
    updateSplitPaymentStatus();
    payOverlay.hidden = false;
  });

  /* Registra el pago en Firestore solo después de validar la forma de pago. */
  let isCharging = false;
  async function cobrar(method, paymentAmounts){
    if(cart.length === 0 || !activeOrderId || isCharging) return;
    const { subtotal, iva, total } = totals();
    const orderId = activeOrderId;
    const buttons = [...payOverlay.querySelectorAll("button")];
    const receiptPaymentAmounts = paymentAmounts || { [method]: total };
    isCharging = true;
    buttons.forEach(button => { button.disabled = true; });
    try{
      await flushOrderSaves();
      const invoiceNumber = await registerSale(
        cart, method, undefined, undefined, paymentAmounts, orderId
      );
      fillTicket({ subtotal, iva, total, paymentAmounts: receiptPaymentAmounts, invoiceNumber });
      payOverlay.hidden = true;
      activeOrderId = null;
      activeOrderDirty = false;
      cart = [];
      renderCart();
      renderOpenOrders();
      const labels = { cash: "efectivo", card: "tarjeta", sinpe: "SINPE", split: "métodos combinados" };
      toast("Venta cobrada con " + labels[method] + " correctamente \u2713");
    }catch(err){
      toast("No se confirmó la venta en Firestore. " + (err.message || "Reintenta sin vaciar el carrito."));
    }finally{
      isCharging = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  document.getElementById("btnPayCash").addEventListener("click", () => cobrar("cash"));
  document.getElementById("btnPayCard").addEventListener("click", () => cobrar("card"));
  document.getElementById("btnPaySinpe").addEventListener("click", () => cobrar("sinpe"));
  document.getElementById("btnPaySplit").addEventListener("click", () => {
    payMethodSelection.hidden = true;
    paySplitSelection.hidden = false;
    Object.values(splitAmountInputs).forEach(input => { input.value = ""; });
    updateSplitPaymentStatus();
  });
  Object.values(splitAmountInputs).forEach(input => {
    input.addEventListener("input", updateSplitPaymentStatus);
  });
  document.getElementById("btnConfirmSplitPayment").addEventListener("click", () => {
    const validation = getSplitPayment();
    if(!validation.valid){
      toast(validation.message);
      return;
    }
    cobrar("split", validation.amounts);
  });
  document.getElementById("btnBackToPaymentMethods").addEventListener("click", () => {
    paySplitSelection.hidden = true;
    payMethodSelection.hidden = false;
  });

  document.getElementById("btnCancelPayMethod").addEventListener("click", () => {
    payOverlay.hidden = true;
  });
  payOverlay.addEventListener("click", e => { if(e.target === payOverlay) payOverlay.hidden = true; });

  function getSplitPayment(){
    const total = totals().total;
    const amounts = {};
    for(const [method, input] of Object.entries(splitAmountInputs)){
      const rawValue = input.value.trim();
      const amount = rawValue === "" ? 0 : Number(rawValue);
      if(!Number.isSafeInteger(amount) || amount < 0){
        return { valid: false, message: "Cada monto debe ser un entero igual o mayor que cero." };
      }
      amounts[method] = amount;
    }
    const usedMethods = Object.values(amounts).filter(amount => amount > 0).length;
    if(usedMethods < 2){
      return { valid: false, message: "Ingresa montos en al menos dos métodos de pago." };
    }
    const remaining = total - Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
    if(remaining !== 0){
      return {
        valid: false,
        message: remaining > 0
          ? "Falta distribuir " + CRC(remaining) + "."
          : "Los montos exceden el total por " + CRC(Math.abs(remaining)) + "."
      };
    }
    return { valid: true, amounts, message: "La suma coincide con el total." };
  }

  function updateSplitPaymentStatus(){
    const total = totals().total;
    const amounts = Object.values(splitAmountInputs).map(input =>
      input.value.trim() === "" ? 0 : Number(input.value)
    );
    const allValid = amounts.every(amount => Number.isSafeInteger(amount) && amount >= 0);
    const remaining = allValid ? total - amounts.reduce((sum, amount) => sum + amount, 0) : NaN;
    const validation = allValid ? getSplitPayment() : { valid: false, message: "Ingresa montos enteros iguales o mayores que cero." };
    const remainingElement = document.getElementById("splitRemainingAmount");
    remainingElement.textContent = Number.isFinite(remaining)
      ? remaining >= 0 ? CRC(remaining) : "Excede por " + CRC(Math.abs(remaining))
      : "—";
    splitStatus.textContent = validation.message;
    splitStatus.classList.toggle("split-payment-status--error", !validation.valid);
    splitStatus.classList.toggle("split-payment-status--valid", validation.valid);
    document.getElementById("btnConfirmSplitPayment").disabled = !validation.valid || isCharging;
  }

  /* ---------- Plantilla de factura simple ---------- */
  function fillTicket({ subtotal, iva, total, paymentAmounts, invoiceNumber }){
    const now = new Date();
    document.getElementById("tkNombre").textContent = NEGOCIO.nombre;
    document.getElementById("tkFecha").textContent = now.toLocaleDateString("es-CR", {
      day: "2-digit", month: "2-digit", year: "numeric"
    }) + " " + now.toLocaleTimeString("es-CR", {
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    });
    document.getElementById("tkNumero").textContent = "FACTURA SIMPLIFICADA: " + invoiceNumber;
    document.getElementById("tkCedula").textContent = NEGOCIO.cedula;
    document.getElementById("tkTelefono").textContent = NEGOCIO.telefono;

    const itemsBody = document.getElementById("tkItems");
    itemsBody.innerHTML = "";
    cart.forEach(item => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${item.qty}x ${escapeHtml(item.name)}</td><td class="num">${CRC(item.price * item.qty)}</td>`;
      itemsBody.appendChild(tr);
    });

    document.getElementById("tkSubtotal").textContent = CRC(subtotal);
    document.getElementById("tkIva").textContent = CRC(iva);
    document.getElementById("tkTotal").textContent = CRC(total);
    const paymentLabels = { cash: "Efectivo (CRC)", card: "Tarjeta", sinpe: "SINPE" };
    const paymentDetails = document.getElementById("tkPaymentDetails");
    paymentDetails.replaceChildren();
    Object.entries(paymentAmounts).forEach(([method, amount]) => {
      if(!paymentLabels[method] || amount <= 0) return;
      const line = document.createElement("div");
      line.className = "ticket-print__line";
      const label = document.createElement("span");
      label.textContent = paymentLabels[method] + ":";
      const value = document.createElement("span");
      value.textContent = CRC(amount);
      line.append(label, value);
      paymentDetails.appendChild(line);
    });
    document.getElementById("tkCambio").textContent = CRC(0);
  }

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function toast(msg){
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("toast--show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("toast--show"), 2200);
  }

  function renderSyncedData(){
    renderGrid();
    renderOpenOrders();
    if(activeOrderId && !getOpenOrders().some(order => order.id === activeOrderId)
      && !activeOrderDirty && pendingOrderSaveCount === 0 && !isCharging){
      activeOrderId = null;
      cart = [];
    }else if(activeOrderId && !activeOrderDirty && pendingOrderSaveCount === 0){
      const activeOrder = getOpenOrders().find(order => order.id === activeOrderId);
      if(activeOrder) cart = activeOrder.items.map(item => ({ ...item }));
    }
    renderCart();
  }

  /* Al volver desde la caché del navegador se cierra el modal, pero se conserva la orden activa. */
  function resetScreen(){
    payOverlay.hidden = true;
    renderOpenOrders();
    renderCart();
  }
  window.addEventListener("pageshow", resetScreen);
  window.addEventListener("vv:cloud-sync", renderSyncedData);
  resetScreen();
})();
