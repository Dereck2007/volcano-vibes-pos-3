(function(){
  "use strict";
  const { NEGOCIO, CATEGORIES, CRC, escapeHtml, registerSale, getProducts } = window.VV;

  let activeCat = "todos";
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

  function addToCart(p){
    const existing = cart.find(i => i.id === p.id);
    if(existing){ existing.qty += 1; }
    else{ cart.push({ id: p.id, name: p.name, price: p.price, qty: 1 }); }
    renderCart();
  }
  function changeQty(id, delta){
    const item = cart.find(i => i.id === id);
    if(!item) return;
    item.qty += delta;
    if(item.qty <= 0){ cart = cart.filter(i => i.id !== id); }
    renderCart();
  }
  function removeItem(id){
    cart = cart.filter(i => i.id !== id);
    renderCart();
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
  }

  document.getElementById("btnLimpiar").addEventListener("click", () => {
    if(cart.length === 0) return;
    cart = [];
    renderCart();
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
    if(cart.length === 0 || isCharging) return;
    const { subtotal, iva, total } = totals();
    const buttons = [...payOverlay.querySelectorAll("button")];
    const receiptPaymentAmounts = paymentAmounts || { [method]: total };
    isCharging = true;
    buttons.forEach(button => { button.disabled = true; });
    try{
      const invoiceNumber = await registerSale(cart, method, undefined, undefined, paymentAmounts);
      fillTicket({ subtotal, iva, total, paymentAmounts: receiptPaymentAmounts, invoiceNumber });
      payOverlay.hidden = true;
      cart = [];
      renderCart();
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

  /* ---------- Estado siempre limpio al entrar a la pantalla ----------
     Si el navegador restaura la página desde su caché (bfcache) al navegar
     con atrás/adelante, el JS no se re-ejecuta y el modal podría quedar
     abierto tal como estaba. Esto garantiza que la pantalla siempre
     arranca en blanco: sin carrito y sin el modal de cobro abierto. */
  function resetScreen(){
    payOverlay.hidden = true;
    cart = [];
    renderCart();
  }
  window.addEventListener("pageshow", resetScreen);
  window.addEventListener("vv:cloud-sync", renderGrid);
  resetScreen();
})();
