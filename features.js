/* Kujira Collectibles, appended features (split from index.html, v3.12, 05/07/2026).
   Ten blocks in original document order: import installer, shared helpers, Booster Packs,
   market read, guide renderer, Sentry errors panel. Loads after app.js. */
// Register the service worker without taking over an open app. A newly
// installed worker waits until the owner explicitly accepts the update, then
// controllerchange reloads once after the new cache is active.
(function() {
  if (!('serviceWorker' in navigator)) return;
  let _kjrWaitingWorker = null;
  let _kjrAcceptedWorker = null;
  let _kjrReloading = false;
  const _kjrWatchedWorkers = new WeakSet();

  function kjrEnsureUpdatePill() {
    let pill = document.getElementById('kjr-update-pill');
    if (pill) return pill;
    pill = document.createElement('div');
    pill.id = 'kjr-update-pill';
    pill.setAttribute('aria-live', 'polite');
    pill.innerHTML = '<span>Update ready</span>' +
      '<button id="kjr-update-pill-action" class="btn btn-primary btn-sm" type="button">Reload now</button>' +
      '<button id="kjr-update-pill-close" type="button" aria-label="Dismiss">✕</button>';
    pill.addEventListener('click', (e) => {
      if (e.target.id === 'kjr-update-pill-close') { e.stopPropagation(); pill.classList.remove('show'); return; }
      if (e.target.id === 'kjr-update-pill-action' && _kjrWaitingWorker) {
        e.target.disabled = true;
        e.target.textContent = 'Updating…';
        _kjrAcceptedWorker = _kjrWaitingWorker;
        try {
          _kjrWaitingWorker.postMessage({ type: 'SKIP_WAITING' });
        } catch (_) {
          _kjrAcceptedWorker = null;
          e.target.disabled = false;
          e.target.textContent = 'Reload now';
        }
      }
    });
    document.body.appendChild(pill);
    return pill;
  }

  function kjrOfferWaitingWorker(worker) {
    if (!worker) return;
    _kjrWaitingWorker = worker;
    kjrEnsureUpdatePill().classList.add('show');
  }

  function kjrWatchInstallingWorker(worker, reg) {
    if (!worker || _kjrWatchedWorkers.has(worker)) return;
    _kjrWatchedWorkers.add(worker);
    const inspect = () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        kjrOfferWaitingWorker(reg.waiting || worker);
      }
    };
    inspect();
    worker.addEventListener('statechange', inspect);
  }

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      if (reg.waiting) kjrOfferWaitingWorker(reg.waiting);
      if (reg.installing) kjrWatchInstallingWorker(reg.installing, reg);
      reg.addEventListener('updatefound', () => {
        kjrWatchInstallingWorker(reg.installing, reg);
      });
    } catch (err) {
      console.warn('SW registration failed');
    }
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!_kjrAcceptedWorker || _kjrReloading) return;
    _kjrReloading = true;
    _kjrAcceptedWorker = null;
    location.reload();
  });
})();
(function(){
  // Don't double-install
  if (window._kjrImportInstalled) return;
  window._kjrImportInstalled = true;

  // Field aliases per table - each entry tries the listed normalized header keys.
  const KJR_IMPORT_SCHEMAS = {
    etbs: {
      dbKey: 'etbs',
      idPrefix: 'etb',
      fields: [
        { out:'status',     aliases:['status'] },
        { out:'product',    aliases:['product','name','card'] },
        { out:'totalPrice', aliases:['totalprice','total','price','totalpricesgd','totalprice$','totalpricesgd'] },
        { out:'condition',  aliases:['condition','cond'] },
        { out:'date',       aliases:['date','datepurchased','purchasedate'] },
      ],
      defaults: { status: 'In Stock', condition: 'Mint' },
    },
    booster_packs: {
      dbKey: 'boosterPacks',
      idPrefix: 'bp',
      fields: [
        { out:'date',       aliases:['date','datepurchased'] },
        { out:'product',    aliases:['product','name'] },
        { out:'unitPrice',  aliases:['unitprice','unit','priceeach','pricepack'] },
        { out:'qty',        aliases:['qty','quantity','count'] },
        { out:'totalPrice', aliases:['totalprice','total','totalpricesgd'] },
        { out:'status',     aliases:['status'] },
        { out:'notes',      aliases:['notes','note','remarks'] },
      ],
      defaults: { status: 'Sealed', qty: '1' },
    },
    booster_boxes: {
      dbKey: 'boosterBoxes',
      idPrefix: 'bb',
      fields: [
        { out:'date',       aliases:['date','datepurchased'] },
        { out:'product',    aliases:['product','name'] },
        { out:'unitPrice',  aliases:['unitprice','unit','priceeach'] },
        { out:'qty',        aliases:['qty','quantity','count'] },
        { out:'totalPrice', aliases:['totalprice','total','totalpricesgd'] },
        { out:'status',     aliases:['status'] },
        { out:'notes',      aliases:['notes','note','remarks'] },
      ],
      defaults: { status: 'Unopened Stock', qty: '1' },
    },
    ebay_purchases: {
      dbKey: 'ebayPurchases',
      idPrefix: 'eb',
      fields: [
        { out:'date',        aliases:['date','column1','datepurchased','purchasedate','column'] },
        { out:'status',      aliases:['status'] },
        { out:'tracking',    aliases:['tracking','buyandshipstatustracking','trackingnumber','trackingno'] },
        { out:'declared',    aliases:['declared','declaredonbuyandship','declaration'] },
        { out:'product',     aliases:['product','name','card'] },
        // priceUsd MUST be unambiguously USD - a generic "price" column might
        // be SGD on a Singapore-side spreadsheet and would mis-bucket the
        // currency. freightSgd MUST be unambiguously freight/shipping - a
        // generic "cost" column often means the card cost, not the shipping
        // surcharge.
        { out:'priceUsd',    aliases:['priceusd','priceusd$','usd','priceus','pricedollars','itemprice','itemcost','ebayprice','price$us'] },
        // Greatly-expanded freight aliases - captures the common variants of
        // Buyandship's shipping/handling column ("Cost (Buyandship)",
        // "Buyandship Freight", "BSh Shipping", "BS Cost", "Freight (SGD)" etc).
        { out:'freightSgd',  aliases:[
            'freightsgd','freight','shipping','shippingsgd','shippingfee','shippingfees','ship',
            'costbuyandship','buyandship','buyandshipfreight','buyandshipcost','buyandshipshipping',
            'bsh','bshfreight','bshcost','bshshipping','bs','bsfreight','bscost',
            'freightsg','freightcost','handling','handlingfee','postage','postagesgd','shippingcost','freightprice'
        ] },
        { out:'totalSgd',    aliases:['totalsgd','totalpricesgd','totalsgd$','totalcost','totalcostsgd','allin','allinsgd','totalprice','grandtotal','grandtotalsgd'] },
        { out:'totalSgdManual', aliases:['totalsgdmanual'], valueType:'boolean' },
        { out:'targetTable', aliases:['targettable','target','goesto'] },
        { out:'receivedAt',  aliases:['receivedat','received'] },
      ],
      defaults: { status: 'Ordered', declared: 'Yes' },
    },
  };

  function parsePastedTable(raw){
    return kjrParseDelimitedTable(raw);
  }

  function mapFields(schema, headers){
    // For each schema field, find the column index that matches any alias.
    const extra = KJR_TABULAR_FIELDS[schema.dbKey].filter(key => !schema.fields.some(field => field.out === key))
      .map(key => ({ out: key, aliases: [kjrTabularHeader(key)] }));
    return schema.fields.concat(extra).map(f => {
      const idx = headers.findIndex(h => f.aliases.includes(h));
      return { ...f, idx };
    });
  }

  async function importNewType(type){
    const raw = document.getElementById('import-data').value.trim();
    if (!raw) { toast('No data to import'); return; }
    const schema = KJR_IMPORT_SCHEMAS[type];
    if (!schema) { toast('Unknown type: ' + type); return; }
    const mode = document.getElementById('import-mode').value;
    let parsed, identities;
    try {
      parsed = parsePastedTable(raw);
      if (parsed) identities = kjrImportRowIdentities(parsed, mode, DB[schema.dbKey] || [], schema.idPrefix);
    } catch (error) { toastError('Import stopped: ' + error.message); return; }
    if (!parsed) { toast('Need header row + at least 1 data row'); return; }
    const mapping = mapFields(schema, parsed.headers);
    if (mapping.some(field => parsed.headers.filter(header => field.aliases.includes(header)).length > 1)) {
      toastError('Import stopped: multiple columns map to the same field'); return;
    }
    const newItems = [];
    const skipped = [];

    // Numeric fields that should be stored as numbers (not "$10.00" strings)
    // so downstream maths and Supabase types stay consistent.
    const NUMERIC = new Set(['totalPrice','unitPrice','priceUsd','freightSgd','totalSgd','qty','marketPrice']);
    const LABELS = {
      totalPrice: 'Total price', unitPrice: 'Unit price', priceUsd: 'USD price',
      freightSgd: 'Freight', totalSgd: 'Total SGD', qty: 'Quantity', marketPrice: 'Market price'
    };
    const skippedRowsHtml = () => skipped.map(row =>
      '<div class="skipped-row-item"><span class="skipped-row-num">Row ' + row.lineNum + '</span>' +
      kjrEscape(row.raw) + '<span style="display:block;color:var(--red);margin-top:2px">' + kjrEscape(row.reason) + '</span></div>'
    ).join('');
    parsed.rows.forEach((vals, i) => {
      const obj = { ...identities[i], ...schema.defaults };
      let invalidReason = '';
      mapping.forEach(m => {
        if (m.out !== 'id' && m.idx >= 0 && vals[m.idx] !== undefined && vals[m.idx] !== '') {
          if (m.valueType === 'boolean') {
            const value = String(vals[m.idx]).trim().toLowerCase();
            if (value === '') return; // Older CSVs may omit or leave this optional flag blank.
            if (value === 'true' || value === 'false') obj[m.out] = value === 'true';
            else invalidReason = invalidReason || 'Manual SGD total must be true or false';
            return;
          }
          if (!NUMERIC.has(m.out)) {
            obj[m.out] = vals[m.idx];
            return;
          }
          const parsedNumber = kjrParseNonNegativeNumber(vals[m.idx], {
            label: LABELS[m.out] || m.out,
            positiveInteger: m.out === 'qty'
          });
          if (!parsedNumber.ok) invalidReason = invalidReason || parsedNumber.reason;
          else obj[m.out] = parsedNumber.value;
        }
      });
      if (invalidReason) {
        skipped.push({ lineNum: i + 2, raw: parsed.rows[i].join('\t'), reason: invalidReason });
        return;
      }
      // require product/name to keep a row
      if (!obj.product) {
        skipped.push({ lineNum: i + 2, raw: parsed.rows[i].join('\t'), reason: 'Product is required' });
        return;
      }
      newItems.push(obj);
    });

    if (!newItems.length) {
      const el = document.getElementById('import-result');
      el.style.display = 'block';
      el.style.color = 'var(--amber)';
      el.innerHTML = '<span style="color:var(--amber)">Nothing imported · ' + skipped.length + ' skipped</span>' +
        (skipped.length ? '<div class="skipped-box"><button class="skipped-toggle" onclick="this.nextElementSibling.classList.toggle(\'open\')">▶ Show ' + skipped.length + ' skipped rows</button><div class="skipped-rows open">' + skippedRowsHtml() + '</div></div>' : '');
      toast('Nothing imported (' + skipped.length + ' invalid row' + (skipped.length === 1 ? '' : 's') + ')');
      return;
    }

    const arr = DB[schema.dbKey] = DB[schema.dbKey] || [];
    if (newItems.some(item => typeof kjrDealerControlledRow === 'function' && kjrDealerControlledRow(schema.dbKey, item))) {
      toastError('Import stopped because Dealer-controlled rows must be changed from Dealer Desk.');
      return;
    }
    if (mode === 'replace' && arr.some(item => typeof kjrDealerControlledRow === 'function' && kjrDealerControlledRow(schema.dbKey, item))) {
      toastError('Replace stopped because the selected table contains Dealer-controlled rows. Resolve them in Dealer Desk first.');
      return;
    }
    const replacementReview = mode === 'replace' ? _captureStateReplacementReview(DB) : null;
    const canReplace = () => kjrImportReplacementAllowed(replacementReview, schema.dbKey, newItems);
    if (mode === 'replace' && !canReplace()) return;
    newItems.forEach(item => kjrStampCreatedMetadata(item, schema.dbKey));
    if (mode === 'replace') {
      if (arr.length && !await kjrConfirm('Replace all ' + arr.length + ' existing ' + esc(type) + ' rows with ' + newItems.length + ' imported? Use Undo (Ctrl+Z) if you change your mind.\n\nCloud-stored rows that no longer exist locally will also be deleted from Supabase.', {ok:'Replace', danger:true})) {
        toast('Import cancelled');
        return;
      }
      if (!canReplace()) return;
      const sbTable = (typeof _tblName === 'function') ? _tblName(schema.dbKey) : schema.dbKey;
      const replacementIds = new Set(newItems.map(row => row.id));
      const oldOnlyRows = arr
        .filter(row => !replacementIds.has(row.id))
        .map(row => ({ table: sbTable, id: row.id, restoreToken: row._restoreToken || '' }));
      if (typeof _prepareReplacementSafety !== 'function' ||
          !await _prepareReplacementSafety({ ...DB, [schema.dbKey]: newItems }, oldOnlyRows, {
            canReplace,
            apply: () => {
              snapshotForUndo();
              DB[schema.dbKey] = newItems;
              newItems.forEach(item => markDirty(schema.dbKey, item.id));
              return saveData() === true;
            },
          })) {
        toastError('Import stopped because its restore and delete recovery state could not be saved safely');
        return;
      }
      // Delete the old IDs in Supabase too - otherwise the cloud keeps the
      // orphans and they merge back in on next load. Awaited (not
      // fire-and-forget) so a failed delete cannot silently resurrect: sbDelete
      // already catches network/HTTP failures internally and queues them onto
      // the pending-delete retry queue (PENDING_DEL_KEY / flushPendingDeletes),
      // but the caller still needs to wait for that to happen and warn the
      // user, otherwise the row keeps existing in Supabase this entire session
      // and the finding's resurrection risk is unchanged (FINDING A2).
      if (typeof sbDelete === 'function') {
        const results = await _runPreflightedDeletes(oldOnlyRows);
        const failCount = results.filter(result => result === false).length;
        if (failCount > 0 && typeof toastError === 'function') {
          let pending = [];
          try {
            const state = _readDeleteState();
            pending = state.valid ? state.state.pending : [];
          } catch(_) {}
          const queuedCount = oldOnlyRows.filter(row => Array.isArray(pending) && pending.some(item =>
            item && item.table === sbTable && item.id === row.id)).length;
          if (queuedCount === failCount) {
            toastError(failCount + ' cloud delete(s) are pending and will retry automatically.');
          } else {
            toastError((failCount - queuedCount) + ' cloud delete(s) could not be queued safely. Check sync before reloading.');
          }
        }
      }
    } else {
      snapshotForUndo && snapshotForUndo();
      newItems.forEach(it => arr.push(it));
      newItems.forEach(it => markDirty(schema.dbKey, it.id));
      saveData();
    }

    // Re-render the relevant tab. (Previously booster_packs was missing here,
    // so a pack import succeeded silently but the table wasn't refreshed.)
    if (type === 'etbs') renderEtbs();
    else if (type === 'booster_boxes') renderBoosterBoxes();
    else if (type === 'booster_packs' && typeof renderBoosterPacks === 'function') renderBoosterPacks();
    else if (type === 'ebay_purchases') renderEbayPurchases();
    if (typeof clLog === 'function') clLog('import', schema.dbKey, type, newItems.length + ' rows · mode=' + mode);

    // Update result banner (same UI affordance the original importData uses)
    const el = document.getElementById('import-result');
    el.style.display = 'block';
    el.style.color = 'var(--green)';
    let h = '<span style="color:var(--green)">✓ Imported ' + newItems.length + ' ' + type + ' records' + (skipped.length ? ' · <span style="color:var(--amber)">' + skipped.length + ' skipped</span>' : '') + '</span>';
    if (skipped.length) {
      const rowsHtml = skippedRowsHtml();
      h += '<div class="skipped-box"><button class="skipped-toggle" onclick="this.nextElementSibling.classList.toggle(\'open\')">▶ Show ' + skipped.length + ' skipped rows</button>' +
           '<div class="skipped-rows">' + rowsHtml + '</div></div>';
    }
    el.innerHTML = h;

    toast('Imported ' + newItems.length + ' ' + type + ' records!');
    if (mode === 'replace') {
      try {
        await saveAllToSupabase();
      } catch(e) {
        console.error('saveAllToSupabase failed after replace-mode import:', e);
        if (typeof toast === 'function') toast('⚠ Cloud sync failed - local data saved. Refresh to retry.');
      }
    } else {
      await _flushDirtyToSupabase();
    }
    clLog && clLog('import', type, newItems.length + ' records imported via paste');
  }

  // Wrap the original importData so the old behavior is untouched.
  const _orig = window.importData;
  window.importData = function(){
    const type = document.getElementById('import-type').value;
    if (KJR_IMPORT_SCHEMAS[type]) return importNewType(type);
    return _orig.apply(this, arguments);
  };
})();
// v3.84: no cancel or click bindings on dialogs here. kjrModalCtrl.open() (app.js) binds Esc and the backdrop tap once per dialog it
// opens. This file used to bind a second pair on every dialog in the page (left from v2.5, before the controller did it), so one Esc on a
// dirty form asked the Discard question twice, and its cancel handler also swallowed Esc on the Discard prompt itself, a dialog the
// controller never opens, because it called preventDefault for a close nothing would then perform.
// ═════════════ Shared helpers ═════════════
function kjrId(p){ return genId(p); }
function kjrEscape(s){ return esc(s); } // alias, esc() in the HELPERS section is the single escaping implementation
// kjrNum - robust numeric parser. Strips $, commas, spaces and any other
// formatting before parseFloat. Returns 0 for empty / invalid input.
// Critical because parseFloat("1,250") returns 1 (stops at the comma) -
// pasting a comma-formatted value used to silently truncate the price.
// Two steps, in this order: _kjrPlainNumber (app.js) reads a clean number, exponent
// form included ("1e3" is 1000, "-1.5e2" is -150, "S$1,250" is 1250), and only text that
// is not a clean number falls to the strip-the-junk regex below, so "(50)" is still 50 and
// "12-5" still 12. Without step one a <input type="number"> value of "1e3" lost its
// letter and became 13. kjrNumOrNull, kjrMoneyStr and _kjrFmtCurrency run the same two steps.
function kjrNum(n){
  if (n == null || n === '') return 0;
  if (typeof n === 'number') return isFinite(n) ? n : 0;
  const plain = _kjrPlainNumber(n);
  if (plain !== null) return plain;
  const x = parseFloat(String(n).replace(/[^0-9.\-]/g, ''));
  return isNaN(x) ? 0 : x;
}
// kjrNumOrNull - the nullable twin of kjrNum, for an OPTIONAL money field (the
// Carousell list price). Blank, whitespace, null, undefined and text with no
// digit all mean "no value" and return null, where kjrNum would say 0, a price
// the owner never typed. A typed "0" is still the number 0. Everything else
// parses exactly as kjrNum does, so the two never disagree on a real number.
// kjrNum keeps returning 0 on purpose: the cost, total and fee callers rely on it.
function kjrNumOrNull(n){
  if (n == null) return null;
  if (typeof n === 'number') return isFinite(n) ? n : null;
  const plain = _kjrPlainNumber(n);
  if (plain !== null) return plain;
  const cleaned = String(n).replace(/[^0-9.\-]/g, '');
  if (!/\d/.test(cleaned)) return null; // '', '-', '.', '--', 'abc', '$'
  const x = parseFloat(cleaned);
  return isNaN(x) ? null : x;
}
// kjrMoneyStr - same sanitisation as kjrNum but returns a clean numeric
// STRING (or '' for empty) for storage in DB fields that round-trip as text.
function kjrMoneyStr(val){
  if (val == null || val === '') return '';
  const plain = _kjrPlainNumber(val);
  if (plain !== null) return String(plain);
  const cleaned = String(val).replace(/[^0-9.\-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return '';
  const n = parseFloat(cleaned);
  return isNaN(n) ? '' : String(n);
}
// Whole-number currency display by default (the app standardised on whole
// numbers everywhere - cents are noise for a collectibles tracker). Keep
// explicit numeric zero visible, while blank and non-numeric values stay blank.
function _kjrFmtCurrency(n, prefix){
  if (n == null || String(n).trim() === '') return '';
  let x = _kjrPlainNumber(n);
  if (x === null) {
    const cleaned = String(n).replace(/[^0-9.\-]/g, '');
    if (cleaned === '' || cleaned === '-' || cleaned === '.') return '';
    x = parseFloat(cleaned);
  }
  if (!Number.isFinite(x)) return '';
  return prefix + Math.round(x).toLocaleString('en-SG');
}
function kjrFmt(n){ return _kjrFmtCurrency(n, 'S$'); }
function fmtUsd(n){ return _kjrFmtCurrency(n, 'US$'); }
function kjrPill(s){
  const c = (s||'').toLowerCase(); const v = kjrEscape(s);
  if (c.includes('sold'))                         return '<span class="kjr-status-pill kjr-pill-sold">'+v+'</span>';
  if (c.includes('trad'))                         return '<span class="kjr-status-pill kjr-pill-traded">'+v+'</span>';
  if (c.includes('cancel'))                       return '<span class="kjr-status-pill kjr-pill-pending">'+v+'</span>';
  if (c.includes('receiv') || c.includes('complete')) return '<span class="kjr-status-pill kjr-pill-received">'+v+'</span>';
  if (c.includes('ship') || c.includes('buyandship') || c.includes('order') || c.includes('pend'))
                                                  return '<span class="kjr-status-pill kjr-pill-pending">'+v+'</span>';
  return '<span class="kjr-status-pill kjr-pill-stock">'+v+'</span>';
}
function kjrStatCard(label, value, tooltip){
  // Info buttons removed; tooltip now lives on the card itself (native title).
  const titleAttr = tooltip ? ' title="' + kjrEscape(tooltip) + '"' : '';
  return '<div class="inv-stat"' + titleAttr + '><div class="inv-stat-label">'+kjrEscape(label)+'</div><div class="inv-stat-value">'+value+'</div></div>';
}

// ═════════════ Sort state ═════════════
const _kjrSort = { etbs:{k:null,dir:1}, boosterBoxes:{k:null,dir:1}, boosterPacks:{k:null,dir:1}, ebayPurchases:{k:null,dir:1} };
function kjrSort(dbKey, k){
  const s = _kjrSort[dbKey];
  s.dir = (s.k === k) ? -s.dir : 1;
  s.k = k;
  if (dbKey === 'etbs') renderEtbs();
  else if (dbKey === 'boosterBoxes') renderBoosterBoxes();
  else if (dbKey === 'boosterPacks') renderBoosterPacks();
  else if (dbKey === 'ebayPurchases') renderEbayPurchases();
}
function kjrApplySort(rows, dbKey){
  const s = _kjrSort[dbKey];
  if (!s.k) return typeof kjrOrderRows === 'function' ? kjrOrderRows(rows, dbKey) : rows;
  const key = s.k;
  const dir = s.dir;
  const DATE_KEYS = new Set(['date','dateListed','datePurchased','dateSold','receivedAt']);
  const NUM_KEYS  = new Set(['costPrice','marketPrice','listPrice','unitPrice','totalPrice',
                             'qty','priceUsd','freightSgd','totalSgd','grade']);
  const isDate = DATE_KEYS.has(key);
  const isNum  = NUM_KEYS.has(key);
  const startsWithDigit = v => /^[\s$]*-?\d/.test(String(v||''));
  return [...rows].sort((a,b)=>{
    const va = a[key], vb = b[key];
    const aE = (va == null || va === ''), bE = (vb == null || vb === '');
    if (aE && bE) return 0;
    if (aE) return 1; if (bE) return -1;
    if (isDate) {
      const ma = dateToMs(va), mb = dateToMs(vb);
      const aInvalidDate = !Number.isFinite(ma), bInvalidDate = !Number.isFinite(mb);
      if (aInvalidDate && bInvalidDate) return 0;
      if (aInvalidDate) return 1; // invalid dates stay last in either direction
      if (bInvalidDate) return -1;
      return (ma - mb) * dir;
    }
    if (isNum) {
      const an = parseFloat(va), bn = parseFloat(vb);
      if (isNaN(an) && isNaN(bn)) return 0;
      if (isNaN(an)) return 1; if (isNaN(bn)) return -1;
      return (an - bn) * dir;
    }
    const an = parseFloat(va), bn = parseFloat(vb);
    if (!isNaN(an) && !isNaN(bn) && /^-?\d+(\.\d+)?$/.test(String(va).trim()) && /^-?\d+(\.\d+)?$/.test(String(vb).trim())) {
      return (an - bn) * dir;
    }
    return String(va).toLowerCase().localeCompare(String(vb).toLowerCase(), undefined, { numeric: true, sensitivity: 'base' }) * dir;
  });
}
function kjrMatchSearch(needle, ...vals){
  if (!needle) return true;
  const n = needle.toLowerCase();
  return vals.some(v => String(v||'').toLowerCase().includes(n));
}

// ─── UNIVERSAL SEARCH ─────────────────────────────────────────────────
// Multi-token "AND" search across every meaningful field in a row.
// Supports:
//   "raw" / "psa 10" / "english"        - text fields
//   "50"  / "50.5"                       - any numeric field within ±$1
//   ">50" / "<100" / ">=20"              - numeric comparators on price fields
//   "may"  / "2025"                      - date fields
//   "in stock" / "received"              - status fields
//   "raw 50"                             - multi-token (BOTH must match)
const _SEARCH_FIELDS = {
  singles:        ['name','set','language','type','condition','status','notes','datePurchased'],
  slabs:          ['name','grader','grade','certNo','rank','language','status','notes','dateListed'],
  sales:          ['product','buyer','dateSold','margin'],
  etbs:           ['product','status','condition','date','notes'],
  boosterBoxes:   ['product','status','date','notes'],
  boosterPacks:   ['product','status','date','notes'],
  ebayPurchases:  ['product','status','tracking','declared','date','targetTable']
};
const _SEARCH_NUMS = {
  singles:        ['costPrice','marketPrice','listPrice','qty','priceAlert'],
  slabs:          ['costPrice','marketPrice','listPrice','priceAlert','grade'],
  sales:          ['costPrice','totalCollected','shippingCost','profit'],
  etbs:           ['totalPrice','marketPrice'],
  boosterBoxes:   ['unitPrice','totalPrice','marketPrice','qty'],
  boosterPacks:   ['unitPrice','totalPrice','marketPrice','qty'],
  ebayPurchases:  ['priceUsd','freightSgd','totalSgd']
};
const _DATE_FIELDS = new Set(['date','dateListed','datePurchased','dateSold','receivedAt']);

function _matchOneToken(token, row, table){
  if (!token) return true;
  const t = token.trim().toLowerCase();
  if (!t) return true;
  // Comparator on numeric fields:  >50, <100, >=20, <=10
  const cmp = t.match(/^(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/);
  if (cmp) {
    const op = cmp[1], v = parseFloat(cmp[2]);
    const nums = _SEARCH_NUMS[table] || [];
    return nums.some(k => {
      const x = parseFloat(row[k]);
      if (isNaN(x)) return false;
      if (op === '>')  return x >  v;
      if (op === '<')  return x <  v;
      if (op === '>=') return x >= v;
      if (op === '<=') return x <= v;
      return false;
    });
  }
  // Pure numeric: match ±$1 on any numeric field, OR exact for qty/grade
  if (/^-?\d+(?:\.\d+)?$/.test(t)) {
    const v = parseFloat(t);
    const nums = _SEARCH_NUMS[table] || [];
    if (nums.some(k => {
      const x = parseFloat(row[k]);
      return !isNaN(x) && Math.abs(x - v) < 1.0;
    })) return true;
    // Also try as a date day-of-month (matches "19" against any date col)
    const dateF = (_SEARCH_FIELDS[table] || []).filter(f => _DATE_FIELDS.has(f));
    if (dateF.some(f => kjrMatchDateFilter(t, row[f]))) return true;
    return false;
  }
  // Date-ish queries (e.g. "may", "2025", "may 2025", "5/2025")
  const looksLikeDate = /^([a-z]{3,9}|\d{4}|\d{1,2}[\/\-]\d{1,2}([\/\-]\d{2,4})?)$|^([a-z]{3,9}\s+\d{4})$/i.test(t);
  if (looksLikeDate) {
    const dateF = (_SEARCH_FIELDS[table] || []).filter(f => _DATE_FIELDS.has(f));
    if (dateF.some(f => kjrMatchDateFilter(t, row[f]))) return true;
    // Don't `return false` here - still allow text fields to match e.g. "may"
    // against a card name.
  }
  // Text fields: substring match on lowercased field value.
  const text = (_SEARCH_FIELDS[table] || []);
  for (const k of text) {
    if (String(row[k]||'').toLowerCase().includes(t)) return true;
  }
  return false;
}

// ── Per-column numeric filter. Supports:
//   ""          → match all (filter empty)
//   "100"       → exact-ish: |val - 100| < 1
//   ">100"      → greater-than (also >=, <, <=)
//   "100-200"   → inclusive range
//   "$100"      → leading $ stripped automatically
// Designed for the Cost / Market / List column filter inputs in inventory
// tables. Returns true if the row's numeric value matches the filter.
function kjrMatchNumFilter(filter, val){
  const f = String(filter == null ? '' : filter).trim().replace(/^\$+/, '');
  if (!f) return true;
  const x = parseFloat(val);
  if (isNaN(x)) return false; // empty market price ≠ matches any filter
  // Range: 100-200 (inclusive)
  const r = f.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
  if (r) {
    const a = parseFloat(r[1]), b = parseFloat(r[2]);
    const lo = Math.min(a,b), hi = Math.max(a,b);
    return x >= lo && x <= hi;
  }
  // Comparator: >100, >=100, <100, <=100
  const c = f.match(/^(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/);
  if (c) {
    const op = c[1], v = parseFloat(c[2]);
    if (op === '>')  return x >  v;
    if (op === '<')  return x <  v;
    if (op === '>=') return x >= v;
    if (op === '<=') return x <= v;
  }
  // Bare number: ±$1 (matches the universal-search behaviour, so users get
  // consistent "feels close" matching across both filter surfaces).
  const v = parseFloat(f);
  if (isNaN(v)) return false;
  return Math.abs(x - v) < 1.0;
}

function kjrMatchUniversal(query, row, table){
  if (!query) return true;
  const tokens = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  // Try whole-string match first (handles "in stock" / "near mint" / "psa 10"
  // as a single phrase, not two AND'd tokens).
  if (_matchOneToken(query, row, table)) return true;
  return tokens.every(tok => _matchOneToken(tok, row, table));
}
function kjrMatchFilter(filter, val){
  if (!filter) return true;
  return String(val||'').toLowerCase().includes(filter.toLowerCase());
}
// Date-aware filter: searches a normalised "D MMM YYYY" representation so
// typing "May" / "2025" / "19 May" / "May 2025" / "5/2025" all work, instead
// of dumb substring matching against whatever raw format the row stored.
function kjrMatchDateFilter(filter, val){
  if (!filter) return true;
  const f = filter.toString().trim().toLowerCase();
  if (!f) return true;
  const canon = toDateMmmYyyy(val).toLowerCase();      // "19 may 2025"
  if (canon.includes(f)) return true;
  // Full month name → 3-letter abbreviation ("august" → "aug", "feb." → "feb").
  // _monthIdxFromString fuzzy-matches typos too.
  const monthIdx = typeof _monthIdxFromString === 'function' ? _monthIdxFromString(f) : -1;
  if (monthIdx >= 0 && canon.includes(MONTHS_LOWER[monthIdx])) return true;
  // "august 2025" / "august-2025" → "aug 2025"
  let m = f.match(/^([a-z]+)[\s\-]+(\d{4})$/);
  if (m) {
    const mi = typeof _monthIdxFromString === 'function' ? _monthIdxFromString(m[1]) : -1;
    if (mi >= 0 && canon.includes(MONTHS_LOWER[mi] + ' ' + m[2])) return true;
  }
  // "5/2025" or "05-2025" → "may 2025"
  m = f.match(/^(\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const mi = parseInt(m[1],10) - 1;
    if (mi >= 0 && mi < 12) return canon.includes(MONTHS_LOWER[mi] + ' ' + m[2]);
  }
  // Numeric month/day. "05" without a year → "may"; or day-of-month.
  m = f.match(/^(\d{1,2})$/);
  if (m) {
    const n = parseInt(m[1],10);
    if (n >= 1 && n <= 12 && canon.includes(MONTHS_LOWER[n-1])) return true;
    if (canon.startsWith(n + ' ')) return true;
  }
  // Year-only: "2025"
  if (/^\d{4}$/.test(f) && canon.endsWith(' ' + f)) return true;
  return false;
}
function _v(id){ const el = document.getElementById(id); return el ? el.value.trim() : ''; }

// Sealed inventory totals have two sources, Unit Price and Quantity. Keep the
// calculation here so the modal input listeners and the save fallback use the
// same rules. Empty or malformed sources produce a blank total, while zero is
// a valid monetary value.
const _KJR_SEALED_TOTAL_TABLES = new Set(['boosterBoxes', 'boosterPacks']);
function _kjrSealedNumber(value){
  if (value == null) return null;
  let raw = String(value).trim();
  if (!raw) return null;
  raw = raw.replace(/,/g, '')
    .replace(/^(?:SGD|USD|S\$|US\$|\$)/i, '')
    .replace(/(?:SGD|USD)$/i, '')
    .trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function kjrCalcSealedTotal(unitPrice, qty){
  const unit = _kjrSealedNumber(unitPrice);
  const count = _kjrSealedNumber(qty);
  if (unit == null || count == null) return '';
  const product = unit * count;
  if (!Number.isFinite(product)) return '';
  return Math.round((product + Number.EPSILON) * 100) / 100;
}
function _kjrSealedSourceFingerprint(value){
  const parsed = _kjrSealedNumber(value);
  if (parsed != null) return 'number:' + parsed;
  return value == null || String(value).trim() === '' ? 'blank' : 'invalid:' + String(value).trim();
}
function _kjrSealedFieldMap(){
  const map = {};
  document.querySelectorAll('#kjr-modal-fields [data-k]').forEach(el => { map[el.dataset.k] = el; });
  return map;
}
function _kjrWireSealedTotal(ctx){
  if (!_KJR_SEALED_TOTAL_TABLES.has(ctx.dbKey)) return;
  const fields = _kjrSealedFieldMap();
  const unitEl = fields.unitPrice, qtyEl = fields.qty, totalEl = fields.totalPrice;
  if (!unitEl || !qtyEl || !totalEl) return;
  const state = ctx._sealedTotal = {
    lastUnit: _kjrSealedSourceFingerprint(ctx.item.unitPrice),
    lastQty: _kjrSealedSourceFingerprint(ctx.item.qty),
  };
  const recalculate = () => {
    const currentUnit = _kjrSealedSourceFingerprint(unitEl.value);
    const currentQty = _kjrSealedSourceFingerprint(qtyEl.value);
    const changed = currentUnit !== state.lastUnit || currentQty !== state.lastQty;
    if (changed) {
      state.lastUnit = currentUnit;
      state.lastQty = currentQty;
    }
    // A source edit always wins over a manually entered total. If nothing has
    // changed, derive only when the total is still blank.
    if (changed || !String(totalEl.value == null ? '' : totalEl.value).trim()) {
      const total = kjrCalcSealedTotal(unitEl.value, qtyEl.value);
      totalEl.value = total === '' ? '' : String(total);
    }
  };
  unitEl.addEventListener('input', recalculate);
  unitEl.addEventListener('change', recalculate);
  qtyEl.addEventListener('input', recalculate);
  qtyEl.addEventListener('change', recalculate);
  // Existing records with an empty total can show the safe derived value as
  // soon as their modal opens. A present value is left alone, including a
  // deliberate discounted total.
  if (!String(totalEl.value == null ? '' : totalEl.value).trim()) {
    const total = kjrCalcSealedTotal(unitEl.value, qtyEl.value);
    if (total !== '') totalEl.value = String(total);
  }
}

// ═════════════ Modal CRUD ═════════════
let _kjrModalCtx = null;
function kjrOpenModal(ctx){
  _kjrModalCtx = ctx;
  document.getElementById('kjr-modal-title').textContent = (ctx.isNew?'Add ':'Edit ') + ctx.singular;
  document.getElementById('kjr-modal-fields').innerHTML = ctx.fields.map(f => {
    const rawValue = ctx.item[f.key];
    const v = f.type === 'date' ? toIsoDateStr(rawValue || '') : (rawValue == null ? '' : rawValue);
    if (f.type === 'select') {
      return '<label class="lbl">'+kjrEscape(f.label)+'</label><select class="fi" data-k="'+f.key+'">' +
        f.options.map(o => '<option value="'+kjrEscape(o)+'"'+(o===v?' selected':'')+'>'+kjrEscape(o||'-')+'</option>').join('') +
        '</select>';
    }
    if (f.type === 'textarea') {
      return '<label class="lbl">'+kjrEscape(f.label)+'</label><textarea class="fi" data-k="'+f.key+'" rows="2">'+kjrEscape(v)+'</textarea>';
    }
    return '<label class="lbl">'+kjrEscape(f.label)+'</label><input class="fi" data-k="'+f.key+'" type="'+(f.type||'text')+'" value="'+kjrEscape(v)+'">';
  }).join('');
  kjrModalCtrl.open(document.getElementById('kjr-modal-back'));
  _kjrWireSealedTotal(ctx);
}
function kjrCloseModal(){ kjrModalCtrl.close(document.getElementById('kjr-modal-back')); _kjrModalCtx = null; }
function kjrSaveModal(){
  if (!_kjrModalCtx) return;
  const { dbKey, item, isNew, after } = _kjrModalCtx;
  // Snapshot for undo BEFORE mutating so Ctrl-Z can recover edits to
  // ETBs / Booster Boxes / Booster Packs / eBay rows (was missing - only
  // add-paths got undo coverage, edits did not).
  if (typeof snapshotForUndo === 'function') snapshotForUndo();
  // Resolve to the actual DB row for edits (the row's JSON was inlined into the
  // onclick handler, so `item` is a *clone*, not a reference). Without this,
  // edits to ETBs / Booster Boxes / eBay Purchases silently no-op.
  const target = isNew ? item : (DB[dbKey].find(r => r.id === item.id) || item);
  if (!isNew && typeof kjrDealerWriteGuard === 'function' && kjrDealerWriteGuard(dbKey, target, 'edit')) return;
  // Snapshot the row BEFORE we mutate so we can diff against it for the
  // changelog entry. (Was logging an empty extra string before.)
  const beforeKjr = isNew ? null : { ...target };
  const modalFields = _kjrSealedFieldMap();
  const sealed = _KJR_SEALED_TOTAL_TABLES.has(dbKey);
  const rawUnitPrice = sealed && modalFields.unitPrice ? modalFields.unitPrice.value : target.unitPrice;
  const rawQty = sealed && modalFields.qty ? modalFields.qty.value : target.qty;
  const rawTotalPrice = sealed && modalFields.totalPrice ? modalFields.totalPrice.value : target.totalPrice;
  const sealedState = sealed && _kjrModalCtx._sealedTotal;
  const sourceChanged = sealed && !!sealedState && (
    _kjrSealedSourceFingerprint(rawUnitPrice) !== sealedState.lastUnit ||
    _kjrSealedSourceFingerprint(rawQty) !== sealedState.lastQty
  );
  Object.values(modalFields).forEach(el => { target[el.dataset.k] = el.value.trim(); });
  // Run through the unified normalizer so manual entries match table format
  // (numbers stored as numbers, dates as "D MMM YYYY", grader uppercase…).
  if (typeof normalizeRecord === 'function') {
    const norm = normalizeRecord(dbKey, target);
    Object.assign(target, norm);
  }
  // The listeners cover normal browser interaction. This save-time fallback
  // also handles programmatic edits, test harnesses and browsers that only
  // dispatch `change`: source edits derive the product, while a blank total
  // may be filled from valid unchanged sources.
  if (sealed && (sourceChanged || String(rawTotalPrice == null ? '' : rawTotalPrice).trim() === '')) {
    target.totalPrice = kjrCalcSealedTotal(rawUnitPrice, rawQty);
  }
  // For eBay rows, also persist the live SGD computation if the user didn't
  // manually override - keeps the table totalSgd in sync with USD×rate+freight.
  // A manual override is persisted onto the row itself (totalSgdManual) so
  // later inline edits (freight/price) know not to clobber it - see
  // kjrEbayInlineEdit, which is the only other totalSgd write path.
  if (dbKey === 'ebayPurchases' && typeof kjrEbayComputeSgd === 'function') {
    const userSetSgd = !!_kjrEbUserEditedSgd;
    if (userSetSgd) {
      target.totalSgdManual = true;
    } else {
      target.totalSgdManual = false; // explicit "use auto-calc" reset clears any prior manual flag
      const c = kjrEbayComputeSgd(target.priceUsd, target.freightSgd, '');
      if (c.computed > 0) target.totalSgd = c.computed;
    }
  }
  // A market price typed in this form is recorded as one typed in the table is (PKMN-103), a save that leaves it as it was records nothing
  if (isNew || _modalMarketPriceEdited(target, beforeKjr)) kjrAddTypedPriceHistory(dbKey, target, String(target.marketPrice ?? ''));
  if (isNew) {
    kjrStampCreatedMetadata(target, dbKey);
    DB[dbKey].push(target);
    if (typeof _pinRecentlyAdded === 'function') _pinRecentlyAdded(dbKey, target.id);
  }
  markDirty(dbKey, target.id);
  saveData();
  const extraKjr = isNew
    ? _clSummary(dbKey, target)
    : (_clDiff(dbKey, beforeKjr, target) || 'no field changes');
  clLog(isNew ? 'add' : 'edit', dbKey, target.product || target.name || target.id, extraKjr);
  kjrCloseModal();
  if (after) after();
}
async function kjrDeleteRow(dbKey, id){
  const idx = DB[dbKey].findIndex(r => r.id === id);
  if (idx < 0) return;
  const row = DB[dbKey][idx];
  if (typeof kjrDealerWriteGuard === 'function' && kjrDealerWriteGuard(dbKey, row, 'delete')) return;
  const label = row.product || row.name || row.tracking || id;
  // Unified deletion: ETB / Booster Box / Booster Pack / eBay rows now go to
  // Trash like Singles/Slabs/Sales. Recoverable from the Trash tab for 30
  // days; previously was a hard delete only recoverable via Ctrl-Z before
  // the next reload.
  if (!await kjrConfirm('Move "' + esc(label) + '" to trash? You can restore it within 30 days from the Trash tab.', {ok:'Move to trash', danger:true})) return;
  if (typeof sendToTrash === 'function' && !await sendToTrash(dbKey, row, 'single')) return;
  const deleteTargets = (typeof _preflightSourceDeletes === 'function')
    ? await _preflightSourceDeletes([{ table: dbKey, rows: [row] }])
    : null;
  if (deleteTargets === null) {
    toastError('Delete stopped because its cloud row could not be queued safely');
    return;
  }
  snapshotForUndo && snapshotForUndo();
  const deletedSnapshot = { ...row };
  DB[dbKey].splice(idx, 1);
  _dirty[dbKey] && _dirty[dbKey].delete(id);
  saveData();
  if (dbKey === 'etbs') renderEtbs();
  else if (dbKey === 'boosterBoxes') renderBoosterBoxes();
  else if (dbKey === 'boosterPacks' && typeof renderBoosterPacks === 'function') renderBoosterPacks();
  else if (dbKey === 'ebayPurchases') renderEbayPurchases();
  if (typeof renderDashboard === 'function') renderDashboard();
  if (typeof clLog === 'function') clLog('delete', dbKey, label, _clSummary(dbKey, deletedSnapshot));
  if (typeof toast === 'function') toast('Moved to trash · view in 🗑 tab');
  // The recoverable Trash snapshot is already confirmed or durably queued.
  // Only now may the source row be removed from Supabase.
  await _runPreflightedDeletes(deleteTargets);
}

// ═════════════ Export CSV (consistent with Singles/Slabs/Sales) ═════════════
// RFC-style quoting: a field is only wrapped in quotes when it contains a
// comma, quote or newline, with internal quotes doubled.
function _kjrCsvField(v){
  return kjrEncodeDelimited([[v]]);
}
function kjrExportCsv(dbKey){
  const rows = DB[dbKey] || [];
  if (!rows.length) { toast && toast('Nothing to export'); return; }
  const colList = KJR_TABULAR_FIELDS[dbKey];
  if (!colList) { toast('Unknown export type'); return; }
  const data = kjrEncodeDelimited([colList, ...rows.map(row => colList.map(key => row[key]))]);
  const blob = new Blob([data], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = dbKey + '_' + new Date().toISOString().slice(0,10) + '.csv';
  a.click(); URL.revokeObjectURL(url);
}

// ═════════════ ETBs ═════════════
const KJR_ETB_FIELDS = [
  { key:'status',      label:'Status',       type:'select', options:['In Stock','Sold','Traded'] },
  { key:'product',     label:'Product',      type:'text' },
  { key:'totalPrice',  label:'Cost Price',   type:'number' },
  { key:'marketPrice', label:'Market Price', type:'number' },
  { key:'condition',   label:'Condition',    type:'select', options:['Mint','Dented','Damaged','Sealed'] },
  { key:'date',        label:'Date',         type:'date' },
];
function kjrOpenEtbModal(idOrItem){
  const isNew = !idOrItem;
  // Edit buttons pass the row id (not the row JSON, which broke on fields
  // containing '&#39;' when inlined into an onclick attribute) - resolve to
  // the live DB record here. A plain object is still accepted defensively.
  let item;
  if (isNew) item = { id: kjrId('etb'), status:'In Stock', condition:'Mint', date:kjrLocalDay() };
  else if (typeof idOrItem === 'string') item = (DB.etbs || []).find(r => r.id === idOrItem) || { id: idOrItem };
  else item = idOrItem;
  kjrOpenModal({ dbKey:'etbs', singular:'ETB', fields:KJR_ETB_FIELDS, item, isNew, after:renderEtbs });
}
// Shared helpers for kjr Available/Sold sectioning so every kjr-style tab
// (ETBs / Booster Boxes / Booster Packs / eBay) renders with the same
// Available-first → collapsed "Sold" section UX as Singles / Slabs.
const _kjrSoldOpen = {}; // { etbs:true, boosterBoxes:false, ... }
function kjrIsActiveStatus(table, status){
  const s = (status||'').toLowerCase();
  if (table === 'etbs')          return s === 'in stock';
  if (table === 'boosterBoxes')  return /unopened|reserved/.test(s);
  if (table === 'boosterPacks')  return /sealed|reserved/.test(s);
  // eBay "active" = anywhere along the pipeline EXCEPT the terminal states
  // Completed (already delivered/pushed) and Cancelled. "Received" (exact,
  // legacy pre-migration value) is also terminal, but only an EXACT match -
  // "Partially Received" is still mid-pipeline and must stay active, so this
  // must NOT be a bare substring test against "received".
  if (table === 'ebayPurchases') return !/^completed$|^cancelled$|^received$/.test(s);
  return s !== 'sold' && s !== 'traded';
}
function kjrToggleSoldSection(table){
  _kjrSoldOpen[table] = !_kjrSoldOpen[table];
  if (table === 'etbs') renderEtbs();
  else if (table === 'boosterBoxes') renderBoosterBoxes();
  else if (table === 'boosterPacks') renderBoosterPacks();
  else if (table === 'ebayPurchases') renderEbayPurchases();
}
function kjrSoldToggleRow(table, soldCount, colspan){
  if (soldCount === 0) return '';
  const open = !!_kjrSoldOpen[table];
  const label = table === 'ebayPurchases' ? 'Completed' : 'Sold / Traded';
  return `<tr class="kjr-sold-divider"><td colspan="${colspan}" style="padding:0">
    <button class="sold-section-toggle" onclick="kjrToggleSoldSection('${table}')">
      <span>${open ? '▼' : '▶'}</span><span>${open ? 'Hide' : 'Show'} ${label}</span>
      <span class="sold-count-badge">${soldCount}</span>
    </button>
  </td></tr>`;
}

function renderEtbs(){
  kjrNavCountsRefresh(); // the sidebar counts (v3.73), a pure read of DB
  const rows = DB.etbs || [];
  const q = _v('kjr-etb-search'), statF = _v('kjr-etb-status'), condF = _v('kjr-etb-cond');
  const cfProd = _v('kjr-etb-cf-product'), cfCond = _v('kjr-etb-cf-cond'), cfDate = _v('kjr-etb-cf-date');
  // Numeric col filters - value as-typed; kjrMatchNumFilter handles the syntax.
  const cfCost = _v('kjr-etb-cf-cost'), cfMkt = _v('kjr-etb-cf-mkt'), cfList = _v('kjr-etb-cf-list');
  const filtered = rows.filter(r =>
    kjrMatchUniversal(q, r, 'etbs') &&
    (!statF || r.status === statF) && (!condF || r.condition === condF) &&
    kjrMatchFilter(cfProd, r.product) && kjrMatchFilter(cfCond, r.condition) && kjrMatchDateFilter(cfDate, r.date) &&
    kjrMatchNumFilter(cfCost, r.totalPrice) && kjrMatchNumFilter(cfMkt, r.marketPrice) && kjrMatchNumFilter(cfList, r.carousellPrice)
  );
  // Default sort: newest input first from persisted creation metadata.
  // User-picked column sort takes over when _kjrSort.etbs.k is set.
  const sortFn = (list) => kjrApplySort(list, 'etbs');
  // Split into active (In Stock) and inactive (Sold / Traded) so we render
  // the same Available-first → collapsed Sold layout as Singles/Slabs.
  const inStock = _pinRecentsToTop(sortFn(filtered.filter(r => kjrIsActiveStatus('etbs', r.status))), 'etbs');
  const inactive = sortFn(filtered.filter(r => !kjrIsActiveStatus('etbs', r.status)));

  // Stats use only In Stock so sold/traded don't inflate exposure totals.
  const totalCost   = inStock.reduce((s,r) => s + kjrNum(r.totalPrice), 0);
  // Market Value must never substitute cost when marketPrice is unset (Julian:
  // "leave it blank and not corrupt the data by giving the cost price"). Sum
  // over priced rows only, matching the zero-fallback convention renderSingles
  // uses for its own Market Price stat card.
  const pricedEtbs  = inStock.filter(r => !kjrSealedMarketInfo('etbs', r).isEstimate);
  const totalMarket = pricedEtbs.reduce((s,r) => s + kjrSealedMarketInfo('etbs', r).value, 0);
  // Profit compares priced rows' own market against their own cost only - never
  // partial market against full cost across the whole In-Stock set.
  const pricedCost  = pricedEtbs.reduce((s,r) => s + kjrNum(r.totalPrice), 0);
  const profit      = totalMarket - pricedCost;
  const profitSign  = profit >= 0 ? '+' : '';
  const pricedCaption = inStock.length > 0 && pricedEtbs.length < inStock.length
    ? '<div style="font-size:10px;color:var(--text3);margin-top:2px">' + pricedEtbs.length + ' of ' + inStock.length + ' priced</div>' : '';
  // Condition split - Mint vs everything else
  const cnd = c => (c||'').toString().trim().toLowerCase();
  const mintCount = inStock.filter(r => cnd(r.condition) === 'mint').length;
  const otherCnd  = inStock.length - mintCount;
  const condPct = n => inStock.length > 0 ? Math.round((n / inStock.length) * 100) : 0;
  const condCard = inStock.length === 0
    ? kjrStatCard('Condition Split', '-')
    : `<div class="inv-stat" title="Mint vs other conditions among In-Stock ETBs">
        <div class="inv-stat-label">Condition Split</div>
        <div class="inv-split-bar">
          ${mintCount ? `<div class="inv-split-raw" style="width:${condPct(mintCount)}%" title="Mint · ${mintCount} (${condPct(mintCount)}%)">${condPct(mintCount) >= 30 ? 'Mint ' + condPct(mintCount) + '%' : condPct(mintCount) >= 10 ? condPct(mintCount) + '%' : ''}</div>` : ''}
          ${otherCnd  ? `<div class="inv-split-sealed" style="width:${condPct(otherCnd)}%" title="Other · ${otherCnd} (${condPct(otherCnd)}%)">${condPct(otherCnd) >= 30 ? 'Other ' + condPct(otherCnd) + '%' : condPct(otherCnd) >= 10 ? condPct(otherCnd) + '%' : ''}</div>` : ''}
        </div>
        <div class="inv-split-legend">
          <span><span class="inv-split-dot inv-split-dot-raw"></span>Mint ${mintCount}</span>
          <span><span class="inv-split-dot inv-split-dot-sealed"></span>Other ${otherCnd}</span>
        </div>
      </div>`;
  document.getElementById('kjr-etb-stats').innerHTML =
    kjrStatCard('Total Cost',   kjrFmt(totalCost) || 'S$0') +
    kjrStatCard('Market Value', (pricedEtbs.length > 0 ? kjrFmt(totalMarket) || 'S$0' : '-') + pricedCaption) +
    kjrStatCard('Available',    inStock.length) +
    condCard;

  const rowHtml = (r, sold) => '<tr' + (sold ? ' class="sold-row"' : '') + '>' +
    '<td data-col-key="status">'+kjrPill(r.status)+'</td>' +
    '<td data-col-key="product" style="text-align:left">'+kjrEscape(r.product)+'</td>' +
    '<td data-col-key="totalPrice" class="num">'+kjrFmt(r.totalPrice)+'</td>' +
    // Inline-editable market price. Blur or Enter writes through updateField,
    // which routes through markDirty + price-history + cloud sync. Same UX as
    // the Singles/Slabs tabs.
    '<td data-col-key="marketPrice" class="num"><input class="kjr-inline" style="width:80px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:right" value="'+kjrEscape(kjrNum(r.marketPrice) > 0 ? '$'+Math.round(kjrNum(r.marketPrice)) : '')+'" placeholder="-" onchange="updateField(\'etbs\',' + kjrInlineArg(r.id) + ',\'marketPrice\',kjrMoneyStr(this.value))"></td>' +
    '<td data-col-key="carousellPrice" class="num"><input class="kjr-inline" style="width:80px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:right" value="'+kjrEscape(kjrNum(r.carousellPrice) > 0 ? '$'+Math.round(kjrNum(r.carousellPrice)) : '')+'" placeholder="-" onchange="updateField(\'etbs\',' + kjrInlineArg(r.id) + ',\'carousellPrice\',kjrMoneyStr(this.value))"></td>' +
    '<td data-col-key="condition">'+kjrEscape(r.condition||'')+'</td>' +
    '<td data-col-key="date">'+kjrEscape(toDateMmmYyyy(r.date)||'')+'</td>' +
    '<td data-col-key="actions"><span class="kjr-row-actions">' +
      '<button class="btn btn-ghost btn-sm" onclick="kjrOpenEtbModal(' + kjrInlineArg(r.id) + ')">Edit</button>' +
      '<button class="btn btn-ghost btn-sm kjr-del-x" onclick="kjrDeleteRow(\'etbs\',' + kjrInlineArg(r.id) + ')" title="Delete" aria-label="Delete">×</button>' +
    '</span></td>' +
    '</tr>';

  let body = inStock.map(r => rowHtml(r, false)).join('');
  if (inStock.length === 0 && inactive.length === 0) {
    body = kjrInvEmptyRow(rows.length > 0
      ? { colspan: 8, filtered: true }
      : { colspan: 8, filtered: false, icon: '📦', title: 'No ETBs yet',
          sub: 'Track Elite Trainer Boxes here, cost, market and Carousell price side by side.',
          ctaLabel: '+ Add ETB', ctaAction: 'kjrOpenEtbModal()' });
  } else if (inStock.length === 0) {
    body = kjrInvEmptyRow({ colspan: 8, filtered: false, icon: '📦', title: 'No In-Stock ETBs',
      sub: 'All tracked ETBs are marked Sold or Traded. Expand Sold / Traded below to see them.',
      ctaLabel: '+ Add ETB', ctaAction: 'kjrOpenEtbModal()' });
  }
  body += kjrSoldToggleRow('etbs', inactive.length, 8);
  if (_kjrSoldOpen.etbs) body += inactive.map(r => rowHtml(r, true)).join('');
  document.getElementById('kjr-etb-body').innerHTML = body;
  // Apply saved column order + wire header drag for this table
  if (typeof _kjrColApply === 'function')  _kjrColApply('etbs');
  if (typeof _kjrColAttach === 'function') _kjrColAttach('etbs');
  if (typeof updateFiltersBadge === 'function') updateFiltersBadge('etbs');
}

// ═════════════ Booster Boxes ═════════════
// The Market (each) cell of a Boxes or Packs row is the price of ONE box or pack. A priced row holding several says its total in the title.
function kjrSealedMarketTitle(table, r) {
  const info = kjrSealedMarketInfo(table, r);
  return !info.isEstimate && info.qty > 1 ? kjrSealedMarketText(info) : '';
}
// A typed price does not redraw the table (focus would be lost), so updateField calls this for the cell's title and the sealed total.
function kjrSealedPriceRefresh(table, row) {
  const key = table + '/' + row.id;
  Array.from(document.querySelectorAll('input[data-sealed-price]')).forEach(input => {
    if (input.getAttribute('data-sealed-price') !== key) return;
    const cell = input.parentNode, title = kjrSealedMarketTitle(table, row);
    if (title) cell.setAttribute('title', title); else cell.removeAttribute('title');
  });
  if (typeof window.renderBbBpStats === 'function') window.renderBbBpStats();
}
const KJR_BB_FIELDS = [
  { key:'date',       label:'Date',         type:'date' },
  { key:'product',    label:'Product',      type:'text' },
  { key:'unitPrice',  label:'Unit Price',   type:'number' },
  { key:'qty',        label:'Quantity',     type:'number' },
  { key:'totalPrice', label:'Total Price',  type:'number' },
  { key:'status',     label:'Status',       type:'select', options:['Unopened Stock','Opened','Sold','Reserved'] },
  { key:'notes',      label:'Notes',        type:'textarea' },
];
function kjrOpenBbModal(idOrItem){
  const isNew = !idOrItem;
  // Edit buttons pass the row id (not the row JSON, which broke on fields
  // containing '&#39;' when inlined into an onclick attribute) - resolve to
  // the live DB record here. A plain object is still accepted defensively.
  let item;
  if (isNew) item = { id: kjrId('bb'), status:'Unopened Stock', date:kjrLocalDay(), qty:1 };
  else if (typeof idOrItem === 'string') item = (DB.boosterBoxes || []).find(r => r.id === idOrItem) || { id: idOrItem };
  else item = idOrItem;
  kjrOpenModal({ dbKey:'boosterBoxes', singular:'Booster Box', fields:KJR_BB_FIELDS, item, isNew, after:renderBoosterBoxes });
}
function renderBoosterBoxes(){
  kjrNavCountsRefresh(); // the sidebar counts (v3.73), a pure read of DB
  const rows = DB.boosterBoxes || [];
  const q = _v('kjr-bb-search'), statF = _v('kjr-bb-status');
  const cfDate = _v('kjr-bb-cf-date'), cfProd = _v('kjr-bb-cf-product'), cfNotes = _v('kjr-bb-cf-notes');
  const cfUnit = _v('kjr-bb-cf-unit'), cfQty = _v('kjr-bb-cf-qty'), cfTotal = _v('kjr-bb-cf-total');
  const cfMkt  = _v('kjr-bb-cf-mkt'),  cfList = _v('kjr-bb-cf-list');
  const filtered = rows.filter(r =>
    kjrMatchUniversal(q, r, 'boosterBoxes') &&
    (!statF || r.status === statF) &&
    kjrMatchDateFilter(cfDate, r.date) && kjrMatchFilter(cfProd, r.product) && kjrMatchFilter(cfNotes, r.notes) &&
    kjrMatchNumFilter(cfUnit, r.unitPrice) && kjrMatchNumFilter(cfQty, r.qty) && kjrMatchNumFilter(cfTotal, r.totalPrice) &&
    kjrMatchNumFilter(cfMkt, r.marketPrice) && kjrMatchNumFilter(cfList, r.carousellPrice)
  );
  const sorted = kjrApplySort(filtered, 'boosterBoxes');
  // Active = Unopened Stock / Reserved (still on hand). Inactive = Opened / Sold.
  const active   = _pinRecentsToTop(sorted.filter(r => kjrIsActiveStatus('boosterBoxes', r.status)), 'boosterBoxes');
  const inactive = sorted.filter(r => !kjrIsActiveStatus('boosterBoxes', r.status));
  const stock = active.filter(r => /unopened/.test((r.status||'').toLowerCase()));
  const sealedVal = stock.reduce((s,r) => s + kjrNum(r.totalPrice), 0);
  const totalQty  = stock.reduce((s,r) => s + (kjrNum(r.qty)||1), 0);
  // Unopened vs Opened/Sold split within the active filter
  const opened = active.filter(r => !/unopened/.test((r.status||'').toLowerCase())).length;
  const splitTotal = stock.length + opened;
  const sealedPct = splitTotal > 0 ? Math.round((stock.length / splitTotal) * 100) : 0;
  const openedPct = 100 - sealedPct;
  const splitCard = splitTotal === 0
    ? kjrStatCard('Status Split', '-')
    : `<div class="inv-stat" title="Sealed vs Opened split among current Booster Box rows">
        <div class="inv-stat-label">Status Split</div>
        <div class="inv-split-bar">
          ${stock.length ? `<div class="inv-split-raw" style="width:${sealedPct}%" title="Sealed · ${stock.length} (${sealedPct}%)">${sealedPct >= 30 ? 'Sealed ' + sealedPct + '%' : sealedPct >= 10 ? sealedPct + '%' : ''}</div>` : ''}
          ${opened      ? `<div class="inv-split-sealed" style="width:${openedPct}%" title="Opened/Other · ${opened} (${openedPct}%)">${openedPct >= 30 ? 'Other ' + openedPct + '%' : openedPct >= 10 ? openedPct + '%' : ''}</div>` : ''}
        </div>
        <div class="inv-split-legend">
          <span><span class="inv-split-dot inv-split-dot-raw"></span>Sealed ${stock.length}</span>
          <span><span class="inv-split-dot inv-split-dot-sealed"></span>Other ${opened}</span>
        </div>
      </div>`;
  document.getElementById('kjr-bb-stats').innerHTML =
    kjrStatCard('Total Cost', kjrFmt(sealedVal) || 'S$0') +
    kjrStatCard('Sealed Units', totalQty.toString()) +
    kjrStatCard('Unopened Lots', stock.length) +
    splitCard;
  const rowHtml = (r, sold) => '<tr' + (sold ? ' class="sold-row"' : '') + '>' +
    '<td data-col-key="date">'+kjrEscape(toDateMmmYyyy(r.date)||'')+'</td>' +
    '<td data-col-key="product" style="text-align:left">'+kjrEscape(r.product||'')+'</td>' +
    '<td data-col-key="unitPrice" class="num">'+kjrFmt(r.unitPrice)+'</td>' +
    '<td data-col-key="qty" class="num">'+kjrEscape(r.qty||'')+'</td>' +
    '<td data-col-key="totalPrice" class="num">'+kjrFmt(r.totalPrice)+'</td>' +
    // Inline market + carousell price - same UX as Singles/Slabs/ETBs.
    '<td data-col-key="marketPrice" class="num"' + (kjrSealedMarketTitle('boosterBoxes', r) ? ' title="' + kjrEscape(kjrSealedMarketTitle('boosterBoxes', r)) + '"' : '') + '><input class="kjr-inline" style="width:80px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:right" value="'+kjrEscape(kjrNum(r.marketPrice) > 0 ? '$'+Math.round(kjrNum(r.marketPrice)) : '')+'" placeholder="-" aria-label="Market price for one box in S$" data-sealed-price="boosterBoxes/' + kjrEscape(r.id) + '" onchange="updateField(\'boosterBoxes\',' + kjrInlineArg(r.id) + ',\'marketPrice\',kjrMoneyStr(this.value))"></td>' +
    '<td data-col-key="carousellPrice" class="num"><input class="kjr-inline" style="width:80px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:right" value="'+kjrEscape(kjrNum(r.carousellPrice) > 0 ? '$'+Math.round(kjrNum(r.carousellPrice)) : '')+'" placeholder="-" onchange="updateField(\'boosterBoxes\',' + kjrInlineArg(r.id) + ',\'carousellPrice\',kjrMoneyStr(this.value))"></td>' +
    '<td data-col-key="status">'+kjrPill(r.status)+'</td>' +
    '<td data-col-key="notes" style="text-align:left;color:var(--text2);font-size:12px">'+kjrEscape(r.notes||'')+'</td>' +
    '<td data-col-key="actions"><span class="kjr-row-actions">' +
      '<button class="btn btn-ghost btn-sm" onclick="kjrOpenBbModal(' + kjrInlineArg(r.id) + ')">Edit</button>' +
      '<button class="btn btn-ghost btn-sm kjr-del-x" onclick="kjrDeleteRow(\'boosterBoxes\',' + kjrInlineArg(r.id) + ')" title="Delete" aria-label="Delete">×</button>' +
    '</span></td>' +
    '</tr>';
  let body = active.map(r => rowHtml(r, false)).join('');
  if (active.length === 0 && inactive.length === 0) {
    body = kjrInvEmptyRow(rows.length > 0
      ? { colspan: 10, filtered: true }
      : { colspan: 10, filtered: false, icon: '📦', title: 'No Booster Boxes yet',
          sub: 'Track sealed Booster Boxes here, cost, market and Carousell price side by side.',
          ctaLabel: '+ Add Booster Box', ctaAction: 'kjrOpenBbModal()' });
  } else if (active.length === 0) {
    body = kjrInvEmptyRow({ colspan: 10, filtered: false, icon: '📦', title: 'No Unopened Booster Boxes',
      sub: 'All tracked Booster Boxes are marked Sold or Traded. Expand Sold / Traded below to see them.',
      ctaLabel: '+ Add Booster Box', ctaAction: 'kjrOpenBbModal()' });
  }
  body += kjrSoldToggleRow('boosterBoxes', inactive.length, 10);
  if (_kjrSoldOpen.boosterBoxes) body += inactive.map(r => rowHtml(r, true)).join('');
  document.getElementById('kjr-bb-body').innerHTML = body;
  const bbTable = document.getElementById('kjr-bb-table');
  if (bbTable) bbTable.classList.toggle('kjr-bb-empty', active.length === 0 && inactive.length === 0);
  if (typeof _kjrColApply === 'function')  _kjrColApply('boosterBoxes');
  if (typeof _kjrColAttach === 'function') _kjrColAttach('boosterBoxes');
  if (typeof updateFiltersBadge === 'function') updateFiltersBadge('boosterBoxes');
}

// ═════════════ eBay Purchases ═════════════
// eBay purchase pipeline - the END state is "Completed" which triggers a
// confirmation modal to push the row(s) into inventory. "Cancelled" is a
// terminal off-pipeline state.
const KJR_EBAY_STATUSES = ['Paid','Shipping to Buyandship','At Buyandship','Ready to Consolidate','Shipping to Singapore','Completed','Cancelled'];
// Order used for "Move to next status" - Cancelled is excluded (terminal).
const KJR_EBAY_PIPELINE = ['Paid','Shipping to Buyandship','At Buyandship','Ready to Consolidate','Shipping to Singapore','Completed'];

// One-time migration: bring legacy status values into the new pipeline.
// Old "Ordered" → "Paid" (the buyer paid; eBay considers it ordered).
// Old "Received" → "Completed" (these are already in the inventory tables).
// Only a row whose status changes is queued: marking every Completed row sent
// the whole table to the cloud with nothing new in it (PKMN-111).
function kjrMigrateEbayStatuses(){
  const flag = 'pokeinv_ebay_status_migration_v1';
  if (localStorage.getItem(flag)) return;
  let changed = 0;
  (DB.ebayPurchases || []).forEach(r => {
    // Case-insensitive exact match so legacy imports like "received" or
    // "COMPLETED" (not just the exact-cased "Received"/"Completed") are
    // caught too - matches kjrIsActiveStatus's own case-insensitive check.
    const status = r.status || '';
    const next = /^ordered$/i.test(status) ? 'Paid' : /^(?:received|completed)$/i.test(status) ? 'Completed' : status;
    if (next === status) return;
    r.status = next;
    markDirty('ebayPurchases', r.id);
    changed++;
  });
  if (changed) saveData();
  _kjrSaveFlag(flag, '1');
}

// Compute Total SGD = USD × current rate + Freight SGD.
// `totalSgdOverride` (manual entry that differs from the auto value) is
// honoured if the user typed a number themselves.
function kjrEbayComputeSgd(priceUsd, freightSgd, overrideSgd){
  const usd = kjrNum(priceUsd);
  const frt = kjrNum(freightSgd);
  const rate = (typeof _sgdRate === 'number' && _sgdRate > 0) ? _sgdRate : 1.27;
  const computed = +(usd * rate + frt).toFixed(2);
  if (overrideSgd !== '' && overrideSgd != null && !isNaN(parseFloat(overrideSgd))) {
    return { computed, used: parseFloat(overrideSgd), rate, overridden: true };
  }
  return { computed, used: computed, rate, overridden: false };
}

// Legacy data may have stored Buyandship freight under a different key name
// (e.g. `freight`, `shippingFee`, `buyandship`, `bshFreight`, …) because the
// CSV they imported from used those headers. This scan moves any such value
// into the canonical `freightSgd` field so the table actually shows it.
const _FREIGHT_ALT_KEYS = [
  'freight','shipping','shippingFee','shippingFees','shippingCost','shippingSgd',
  'buyandship','buyandshipFreight','buyandshipCost','buyandshipShipping',
  'bsh','bshFreight','bshCost','bshShipping','bs','bsFreight','bsCost',
  'freightSg','freightCost','handling','handlingFee','postage','postageSgd',
  'cost','costbuyandship','costBuyandship','freightprice','freightPrice'
];
function kjrEbayBackfillFreight(){
  let changed = 0;
  (DB.ebayPurchases || []).forEach(r => {
    if (kjrNum(r.freightSgd) > 0) return; // already populated, skip
    for (const k of _FREIGHT_ALT_KEYS) {
      if (r[k] != null && r[k] !== '' && kjrNum(r[k]) > 0) {
        r.freightSgd = kjrNum(r[k]);
        markDirty('ebayPurchases', r.id);
        changed++;
        break;
      }
    }
  });
  if (changed && typeof saveData === 'function') saveData();
  return changed;
}

// Backfill: for any existing eBay row missing totalSgd, fill it from
// USD × rate + freight. Doesn't mark dirty unless something actually changes.
function kjrEbayBackfillTotals(){
  let changed = 0;
  (DB.ebayPurchases || []).forEach(r => {
    if (r.totalSgdManual) return;
    if ((r.totalSgd === '' || r.totalSgd == null || kjrNum(r.totalSgd) === 0) && (kjrNum(r.priceUsd) > 0 || kjrNum(r.freightSgd) > 0)) {
      const calc = kjrEbayComputeSgd(r.priceUsd, r.freightSgd, '');
      r.totalSgd = calc.computed;
      markDirty('ebayPurchases', r.id);
      changed++;
    }
  });
  if (changed) { saveData(); if (typeof toast === 'function') toast('Backfilled SGD totals on ' + changed + ' row(s)'); }
  return changed;
}

// ── Date helpers for the eBay edit modal ─────────────────────────────────
// Records are normalised to "D MMM YYYY" by normalizeRecord (e.g. "16 May 2026"),
// but <input type="date"> only renders ISO "YYYY-MM-DD". Without this round-trip
// the date field appears blank every time you re-open the edit modal.
function _kjrDateToIso(val){
  if (!val) return '';
  const s = String(val).trim();
  if (!s) return '';
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s)) {
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    return m[1] + '-' + String(+m[2]).padStart(2,'0') + '-' + String(+m[3]).padStart(2,'0');
  }
  const m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (m && typeof _monthIdxFromString === 'function') {
    const mi = _monthIdxFromString(m[2]);
    if (mi >= 0) return m[3] + '-' + String(mi+1).padStart(2,'0') + '-' + String(+m[1]).padStart(2,'0');
  }
  return '';
}

// ── Auto-detect target inventory table from product string ───────────────
// Mirrors Quick Entry: parseSmartLine handles slab vs single, and we layer
// ETB / Booster Box / Pack keyword detection on top. Used by both the eBay
// modal's product input (auto-set "When received, push into…") and the
// kjrOpenCompleteModal pre-population step.
function kjrDetectTargetTable(productStr){
  const s = String(productStr || '').trim();
  if (!s) return '';

  // Use the same parser as Quick Entry first. This keeps notes and explicit
  // slab markers out of the sealed-product classifier, while preserving a
  // graded slab when its name happens to contain a sealed-product phrase.
  if (typeof parseSmartLine === 'function') {
    const parsed = parseSmartLine(s);
    if (parsed && parsed.type === 'slab') return 'slabs';
    if (parsed && parsed.targetTable) return parsed.targetTable;
  }
  // Fallback for any caller that loads this helper before app.js. The product
  // phrases are intentionally specific so ordinary card names containing
  // "pack" do not get routed into Booster Packs.
  if (typeof _quickEntrySealedTable === 'function') {
    const sealedTable = _quickEntrySealedTable(s);
    if (sealedTable) return sealedTable;
  }
  if (/\betb(?:s)?\b|\belite\s+trainer\s+box(?:es)?\b/i.test(s)) return 'etbs';
  if (/\bbooster\s+box(?:es)?\b/i.test(s)) return 'boosterBoxes';
  if (/\b(?:booster\s+pack(?:s)?|booster\s+bundle(?:s)?|sleeved\s+booster(?:s)?|booster\s+sleeve(?:s)?|blister\s+pack(?:s)?)\b/i.test(s)) return 'boosterPacks';
  return 'singles';
}

// ── Multi-item product parser ────────────────────────────────────────────
// Splits a Product string like "Jirachi XY67a $82.95 and Gyarados 21 $20"
// or a newline-separated list into individual {name, usdPrice} items.
// Returns [] when only 0–1 items have a $ amount (we treat that as a
// single-item transaction - no proportional splitting needed).
function kjrParseMultiItemProduct(text){
  const raw = String(text || '').trim();
  if (!raw) return [];
  const chunks = raw
    .split(/\s+and\s+|\s*[,;]\s*|\s*\+\s*|\s*\/\s*|\n+/i)
    .map(c => c.trim())
    .filter(Boolean);
  if (chunks.length < 2) return [];
  const items = chunks.map(chunk => {
    // Prefer a trailing $ amount; fall back to the first $ anywhere in the chunk.
    let m = chunk.match(/\$\s*([\d]+(?:\.\d{1,2})?)\s*(?:usd)?\s*$/i);
    if (!m) m = chunk.match(/\$\s*([\d]+(?:\.\d{1,2})?)/);
    let usdPrice = 0, name = chunk;
    if (m) {
      usdPrice = parseFloat(m[1]) || 0;
      name = chunk.slice(0, m.index).trim() + ' ' + chunk.slice(m.index + m[0].length).trim();
      name = name.replace(/[\s\-–,]+$/g,'').replace(/^[\s\-–,]+/g,'').trim();
    }
    return { name, usdPrice };
  });
  // Multi-item detection requires ≥2 chunks with an explicit USD price.
  if (items.filter(i => i.usdPrice > 0).length < 2) return [];
  return items;
}

function kjrOpenEbayModal(idOrItem){
  const isNew = !idOrItem;
  // Edit buttons pass the row id (not the row JSON, which broke on fields
  // containing '&#39;' when inlined into an onclick attribute). A plain
  // object is still accepted defensively (e.g. any future caller).
  let item;
  if (isNew) item = { id: kjrId('eb'), status:'Paid', date:kjrLocalDay(), declared:'No' };
  else if (typeof idOrItem === 'string') item = { id: idOrItem };
  else item = idOrItem;
  // Resolve to the live DB record on edit so changes persist.
  const target = isNew ? item : (DB.ebayPurchases.find(r => r.id === item.id) || item);
  _kjrModalCtx = { dbKey:'ebayPurchases', singular:'Purchase', item: target, isNew, after: renderEbayPurchases };
  document.getElementById('kjr-modal-title').textContent = (isNew ? 'Add ' : 'Edit ') + 'Purchase';
  const rate = (typeof _sgdRate === 'number' && _sgdRate > 0) ? _sgdRate.toFixed(4) : '1.2700';
  const statusOpts = KJR_EBAY_STATUSES.map(s => `<option value="${s}" ${s===(target.status||'')?'selected':''}>${s}</option>`).join('');
  const declaredOpts = ['','Yes','No','N/A'].map(s => `<option value="${s}" ${s===(target.declared||'')?'selected':''}>${s||'-'}</option>`).join('');
  const targetLabels = { '':'', singles:'Singles', slabs:'Slabs', etbs:'ETBs', boosterBoxes:'Booster Boxes', boosterPacks:'Booster Packs' };
  const targetOpts = Object.keys(targetLabels).map(s => `<option value="${s}" ${s===(target.targetTable||'')?'selected':''}>${targetLabels[s]}</option>`).join('');
  // Track whether the user has manually picked a target. Once they have,
  // auto-detection stops fighting them.
  _kjrEbUserPickedTarget = !!(target.targetTable);
  // Convert stored "D MMM YYYY" → "YYYY-MM-DD" so the date input populates.
  // Existing blank or invalid dates stay blank. New purchases keep today's
  // default, so editing another field cannot invent a purchase date.
  const dateIso = _kjrDateToIso(target.date) || (isNew ? kjrLocalDay() : '');
  // Field blocks. Status and Freight only show when editing an existing
  // purchase - a new purchase sets status via the pipeline and freight inline
  // in the table, so the Add form stays to the essentials.
  const fDate = `
      <div class="form-group">
        <label class="lbl">Date</label>
        <input class="fi" data-k="date" type="date" value="${kjrEscape(dateIso)}">
      </div>`;
  const fStatus = `
      <div class="form-group">
        <label class="lbl">Status</label>
        <select class="fi" data-k="status">${statusOpts}</select>
      </div>`;
  const fProduct = `
      <div class="form-group full">
        <label class="lbl">Product <span style="font-weight:400;color:var(--text3);font-size:10px;text-transform:none;letter-spacing:0">Separate with "and", or add line spacing per card</span></label>
        <textarea class="fi" data-k="product" id="kjr-eb-product" rows="2" placeholder="Card Name" oninput="kjrEbayAutoTarget()" style="resize:vertical;min-height:38px;font-family:inherit">${kjrEscape(target.product||'')}</textarea>
      </div>`;
  const fTracking = `
      <div class="form-group">
        <label class="lbl">Tracking #</label>
        <input class="fi" data-k="tracking" type="text" value="${kjrEscape(target.tracking||'')}">
      </div>`;
  const fDeclared = `
      <div class="form-group">
        <label class="lbl">Declared on Buyandship?</label>
        <select class="fi" data-k="declared">${declaredOpts}</select>
      </div>`;
  const fPriceUsd = `
      <div class="form-group">
        <label class="lbl">Price (USD)</label>
        <input class="fi" data-k="priceUsd" id="kjr-eb-usd" type="number" step="0.01" min="0" inputmode="decimal" value="${kjrEscape(target.priceUsd||'')}" placeholder="0.00" oninput="kjrEbayRecalc()">
      </div>`;
  const fFreight = `
      <div class="form-group">
        <label class="lbl">Buyandship Freight (SGD)</label>
        <input class="fi" data-k="freightSgd" id="kjr-eb-frt" type="number" step="0.01" min="0" inputmode="decimal" value="${kjrEscape(target.freightSgd||'')}" placeholder="0.00" oninput="kjrEbayRecalc()">
      </div>`;
  const fTotal = `
      <div class="form-group full">
        <label class="lbl" style="display:flex;align-items:center;gap:8px">
          Total (SGD)
          <span id="kjr-eb-rate-chip" style="font-size:10px;font-weight:500;color:var(--text3);text-transform:none;letter-spacing:0">USD:SGD ${rate}</span>
          <button id="kjr-eb-reset" type="button" class="link-button" style="font-size:10px;color:var(--accent);text-transform:none;letter-spacing:0;display:none;margin-left:auto" onclick="kjrEbayResetTotal()">↺ use auto-calc</button>
        </label>
        <input class="fi" data-k="totalSgd" id="kjr-eb-sgd" type="number" step="0.01" min="0" inputmode="decimal" value="${kjrEscape(target.totalSgd||'')}" oninput="kjrEbayUserEditedSgd()">
      </div>`;
  const fPush = `
      <div class="form-group full">
        <label class="lbl">When received, push into <span id="kjr-eb-target-hint" style="font-weight:400;color:var(--text3);font-size:10px;text-transform:none;letter-spacing:0"></span></label>
        <select class="fi" data-k="targetTable" id="kjr-eb-target" onchange="kjrEbayUserPickedTarget()">${targetOpts}</select>
      </div>`;
  const fields = isNew
    ? fDate + fDeclared + fProduct + fTracking + fPriceUsd + fTotal + fPush
    : fDate + fStatus + fProduct + fTracking + fDeclared + fPriceUsd + fFreight + fTotal + fPush;
  document.getElementById('kjr-modal-fields').innerHTML = `<div class="form-grid">${fields}</div>`;
  kjrModalCtrl.open(document.getElementById('kjr-modal-back'));
  // Prefer the persisted per-row flag (set by this fix's save path onward) so
  // an unrelated edit (date, tracking, status...) doesn't silently re-stamp
  // totalSgdManual on a row whose total was only ever auto-computed. Rows
  // saved before this change carry no totalSgdManual, so they fall back to
  // the old presence-of-total heuristic to preserve their existing behaviour.
  _kjrEbUserEditedSgd = (target.totalSgdManual !== undefined) ? !!target.totalSgdManual : !!(target.totalSgd && target.totalSgd !== '');
  kjrEbayRecalc(); // initial render of breakdown
  // Run auto-detection once on open so a freshly-typed (or pre-filled) product
  // populates the target field. Respects an existing user pick (above flag).
  kjrEbayAutoTarget();
}

// Track whether the user has manually overridden the auto-computed SGD total.
let _kjrEbUserEditedSgd = false;
// Track whether the user has manually picked a target inventory table. Once
// they have, auto-detect stops overwriting their choice on every keystroke.
let _kjrEbUserPickedTarget = false;
function kjrEbayUserPickedTarget(){ _kjrEbUserPickedTarget = true; }
function kjrEbayAutoTarget(){
  if (_kjrEbUserPickedTarget) return;
  const prodEl = document.getElementById('kjr-eb-product');
  const tgtEl  = document.getElementById('kjr-eb-target');
  const hintEl = document.getElementById('kjr-eb-target-hint');
  if (!prodEl || !tgtEl) return;
  const productStr = prodEl.value || '';
  // Multi-item lines route to a mixed bag - the per-item table is decided
  // later in the complete modal, so we just flag the user and clear the
  // top-level target.
  const multi = kjrParseMultiItemProduct(productStr);
  if (multi.length >= 2) {
    tgtEl.value = '';
    if (hintEl) hintEl.textContent = '- ' + multi.length + ' items detected, target set per-item on push-to-complete';
    return;
  }
  // Never clobber an existing non-empty selection (auto-detected earlier, or
  // picked by the user without triggering onchange e.g. programmatically) -
  // only auto-fill while the field is still blank.
  if (tgtEl.value) return;
  const detected = kjrDetectTargetTable(productStr);
  if (detected) {
    tgtEl.value = detected;
    if (hintEl) hintEl.textContent = '- auto-detected from product';
  }
}
function kjrEbayUserEditedSgd(){
  _kjrEbUserEditedSgd = true;
  document.getElementById('kjr-eb-reset').style.display = 'inline';
  kjrEbayRecalc();
}
function kjrEbayResetTotal(){
  _kjrEbUserEditedSgd = false;
  document.getElementById('kjr-eb-sgd').value = '';
  document.getElementById('kjr-eb-reset').style.display = 'none';
  kjrEbayRecalc();
}
function kjrEbayRecalc(){
  const usdEl = document.getElementById('kjr-eb-usd');
  const frtEl = document.getElementById('kjr-eb-frt');
  const sgdEl = document.getElementById('kjr-eb-sgd');
  const bdEl  = document.getElementById('kjr-eb-breakdown');
  if (!usdEl || !sgdEl) return;
  const frtVal = frtEl ? frtEl.value : '';
  const calc = kjrEbayComputeSgd(usdEl.value, frtVal, '');
  if (!_kjrEbUserEditedSgd) {
    sgdEl.value = calc.computed > 0 ? Math.round(calc.computed) : '';
  }
  const usd = kjrNum(usdEl.value), frt = kjrNum(frtVal);
  const usdInSgd = +(usd * calc.rate).toFixed(2);
  if (bdEl) bdEl.innerHTML =
    `US$${Math.round(usd)} × ${calc.rate.toFixed(4)} = S$${Math.round(usdInSgd)}` +
    `  +  S$${Math.round(frt)} freight` +
    `  =  <strong style="color:var(--text)">S$${Math.round(calc.computed)}</strong>` +
    (_kjrEbUserEditedSgd ? '<br><span style="color:var(--amber)">⚠ Total SGD manually overridden - click ↺ to revert.</span>' : '');
}
function renderEbayPurchases(){
  // Auto-backfill any rows missing totalSgd before computing stats so the
  // "SGD All-In" total is correct even for legacy data.
  kjrEbayBackfillTotals();
  kjrEbayBackfillFreight && kjrEbayBackfillFreight();
  const rows = DB.ebayPurchases || [];
  const q = _v('kjr-ebay-search'), statF = _v('kjr-ebay-status');
  const cfDate = _v('kjr-ebay-cf-date'), cfTrack = _v('kjr-ebay-cf-tracking'), cfProd = _v('kjr-ebay-cf-product');
  const cfUsd = _v('kjr-ebay-cf-usd'), cfFreight = _v('kjr-ebay-cf-freight'), cfSgd = _v('kjr-ebay-cf-sgd');
  const filtered = rows.filter(r =>
    kjrMatchUniversal(q, r, 'ebayPurchases') &&
    (!statF || r.status === statF) &&
    kjrMatchDateFilter(cfDate, r.date) && kjrMatchFilter(cfTrack, r.tracking) && kjrMatchFilter(cfProd, r.product) &&
    kjrMatchNumFilter(cfUsd, r.priceUsd) && kjrMatchNumFilter(cfFreight, r.freightSgd) && kjrMatchNumFilter(cfSgd, r.totalSgd)
  );
  const sorted = kjrApplySort(filtered, 'ebayPurchases');
  // Stat cards are deliberately GLOBAL - they summarise the whole pipeline,
  // not just what the search/column filters currently narrow the table to.
  // Both "Transit Exposure" and "Shipment Count" and the pipeline breakdown
  // below all derive from this same unfiltered active set so the cards never
  // disagree with each other while the user is filtering the table.
  const allActive = (DB.ebayPurchases || []).filter(r => !['Completed','Cancelled'].includes(r.status));
  // Resolve each row's effective SGD total - uses stored value if present,
  // otherwise the computed USD×rate + freight fallback.
  const effectiveSgd = r => kjrNum(r.totalSgd) > 0 ? kjrNum(r.totalSgd) : kjrEbayComputeSgd(r.priceUsd, r.freightSgd, '').computed;
  const sgdInTransitGlobal = allActive.reduce((s,r) => s + effectiveSgd(r), 0);
  // Pipeline breakdown card - one row per active stage, with a dot indicator
  const ACTIVE_STAGES = KJR_EBAY_PIPELINE.filter(s => s !== 'Completed');
  const SHORT_LABELS = {'Paid':'Paid','Shipping to Buyandship':'→ BaS','At Buyandship':'At BaS','Ready to Consolidate':'Consol.','Shipping to Singapore':'→ SG','Completed':'Done'};
  const pipelineSteps = ACTIVE_STAGES.map((step, i) => {
    const cnt = allActive.filter(r => r.status === step).length;
    const active = cnt > 0;
    const bg    = active ? 'var(--accent)' : 'transparent';
    const border= active ? 'var(--accent)' : 'var(--border2)';
    const txtCol= active ? 'var(--accent-fg)' : 'var(--text3)';
    const conn  = i > 0 ? `<div style="flex:1;height:2px;background:${allActive.filter(r=>KJR_EBAY_PIPELINE.indexOf(r.status)>=i).length>0&&allActive.filter(r=>KJR_EBAY_PIPELINE.indexOf(r.status)>=i-1).length>0?'var(--accent)':'var(--border2)'};margin-bottom:18px;min-width:6px"></div>` : '';
    const dot   = `<div style="width:24px;height:24px;border-radius:50%;background:${bg};border:2px solid ${border};color:${txtCol};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;flex-shrink:0">${active ? cnt : ''}</div>`;
    const lbl   = `<div style="font-size:11px;color:${active?'var(--text2)':'var(--text3)'};text-align:center;white-space:nowrap;margin-top:4px;font-weight:${active?600:400}">${SHORT_LABELS[step]||step}</div>`;
    return conn + `<div style="display:flex;flex-direction:column;align-items:center;flex-shrink:0">${dot}${lbl}</div>`;
  }).join('');
  const pipelineCard = `<div class="inv-stat" style="min-width:280px"><div class="inv-stat-label" style="margin-bottom:10px">Pipeline</div><div style="display:flex;align-items:center;width:100%">${pipelineSteps || '<div style="color:var(--text3);font-size:11px">All clear</div>'}</div></div>`;
  document.getElementById('kjr-ebay-stats').innerHTML =
    kjrStatCard('Transit Exposure', 'S$'+Math.round(sgdInTransitGlobal), 'Total SGD value of shipments not yet Completed or Cancelled') +
    kjrStatCard('Shipment Count', allActive.length, 'Number of shipments not yet Completed or Cancelled') +
    pipelineCard;
  const active   = _pinRecentsToTop(sorted.filter(r => kjrIsActiveStatus('ebayPurchases', r.status)), 'ebayPurchases');
  const inactive = sorted.filter(r => !kjrIsActiveStatus('ebayPurchases', r.status));
  const rowHtml = (r, sold) => {
    const isCompleted = (r.status||'').toLowerCase() === 'completed';
    const isCancelled = (r.status||'').toLowerCase() === 'cancelled';
    // Status is advanced by clicking the pipeline dots below - no per-row
    // push button in the Actions column.

    // ── Pipeline timeline component ──
    // Six little dots, one per status. Filled & teal up to and including the
    // current step; outline for everything ahead. Click any dot to jump the
    // row directly to that status (faster than the bulk button for one-offs).
    const curIdx = kjrEbayPipelineIndex(r.status);
    // Price pill rides the right edge of the status-label row (mobile only -
    // see .eb-tl-price / .eb-tl-labelrow CSS). Desktop already has its own
    // priceUsd column, so this is purely a mobile-card affordance.
    const priceSpan = kjrNum(r.priceUsd) > 0 ? '<span class="eb-tl-price">US$' + Math.round(kjrNum(r.priceUsd)) + '</span>' : '';
    const timeline = isCancelled
      ? '<div class="eb-tl-cancel">- Cancelled -</div>'
      : '<div class="eb-tl" title="Click any step to jump this row directly to it">' +
        KJR_EBAY_PIPELINE.map((step, i) => {
          const cls = i < curIdx ? 'eb-tl-done' : (i === curIdx ? 'eb-tl-now' : 'eb-tl-todo');
          const conn = i > 0 ? '<span class="eb-tl-conn ' + (i <= curIdx ? 'eb-tl-conn-done' : '') + '"></span>' : '';
          return conn +
            '<button class="eb-tl-dot ' + cls + '" onclick="kjrEbaySetStatus(' + kjrInlineArg(r.id) + ',\''+step.replace(/'/g,"\\'")+'\')" title="' + step + '">' +
              (i === curIdx ? '●' : (i < curIdx ? '✓' : '')) +
            '</button>';
        }).join('') +
        '</div><div class="eb-tl-labelrow"><div class="eb-tl-label">' + kjrEscape(r.status || 'Unknown') + '</div>' + priceSpan + '</div>';

    const storedSgd = kjrNum(r.totalSgd);
    const sgdCell = storedSgd > 0
      ? '<td class="num" data-col-key="totalSgd">' + kjrFmt(r.totalSgd) + '</td>'
      : (kjrNum(r.priceUsd) > 0 || kjrNum(r.freightSgd) > 0
          ? '<td class="num" data-col-key="totalSgd" style="color:var(--text3)" title="Auto: USD×rate + freight (saved on edit)">~$' + Math.round(kjrEbayComputeSgd(r.priceUsd, r.freightSgd, '').computed) + '</td>'
          : '<td class="num" data-col-key="totalSgd">-</td>');

    // Last Updated cell - manual-sync indicator. Renders "5d ago" with a
    // tooltip showing the absolute time, and an amber dot when older than
    // 3 days so stale rows visually flag themselves.
    const updatedCell = (() => {
      const ts = r.lastUpdated || 0;
      if (!ts) return '<td class="num" data-col-key="lastUpdated" style="color:var(--text3);font-size:11px" title="Never synced">never</td>';
      const ms = Date.now() - ts;
      const days = Math.floor(ms / 86400000);
      const hours = Math.floor(ms / 3600000);
      let label;
      if (days >= 1) label = days + 'd ago';
      else if (hours >= 1) label = hours + 'h ago';
      else label = Math.max(1, Math.floor(ms/60000)) + 'm ago';
      const stale = days >= 3 && !isCompleted && !isCancelled;
      const dot = stale ? '<span style="color:var(--amber);margin-right:3px">●</span>' : '';
      const abs = new Date(ts).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
      return '<td class="num" data-col-key="lastUpdated" style="font-size:11px;color:' + (stale ? 'var(--amber)' : 'var(--text3)') + '" title="Last sync: ' + abs + (stale ? ' - older than 3 days, consider re-checking Buyandship' : '') + '">' + dot + label + '</td>';
    })();

    // Declared on Buyandship cell - clickable to cycle Yes → No → N/A → Yes.
    const declVal = (r.declared || '').trim();
    const declCol = declVal === 'No' ? 'var(--amber)' : (declVal === 'Yes' ? 'var(--text2)' : 'var(--text3)');
    const declaredCell = '<td data-col-key="declared" style="text-align:center;font-size:11px;color:' + declCol + '"><button type="button" class="eb-declared-button" title="Toggle declared status" onclick="kjrToggleDeclared(' + kjrInlineArg(r.id) + ')">' + kjrEscape(declVal || '-') + '</button></td>';

    const isSel = _kjrEbaySel.has(r.id);
    return '<tr data-id="' + kjrEscape(r.id) + '"' + (sold ? ' class="sold-row"' : '') + (isSel ? ' style="background:var(--accent-soft)"' : '') + '>' +
      '<td data-col-key="_cb" class="cb-col"><input type="checkbox" class="row-cb" ' + (isSel ? 'checked' : '') + ' onchange="kjrEbayToggleRow(' + kjrInlineArg(r.id) + ',this.checked)"></td>' +
      '<td data-col-key="date">'+kjrEscape(toDateMmmYyyy(r.date)||'')+'</td>' +
      '<td data-col-key="product">' +
        kjrEscape(r.product||'') +
        '<div class="eb-mobile-meta">' +
          (r.tracking ? '<button class="eb-meta-track-chip" onclick="kjrCopyTracking(this,' + kjrInlineArg(r.tracking) + ')" title="Copy: '+kjrEscape(r.tracking)+'">#'+kjrEscape(String(r.tracking).slice(-4))+'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="10" height="10" style="opacity:0.6;margin-left:2px;flex-shrink:0"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>' : '') +
          '<button class="eb-meta-decl-pill" style="color:'+declCol+';border-color:'+(declVal==='No'?'var(--amber)':declVal==='Yes'?'var(--green)':'var(--border)')+'" onclick="kjrToggleDeclared(' + kjrInlineArg(r.id) + ')">'+kjrEscape(declVal||'-')+'</button>' +
        '</div>' +
      '</td>' +
      '<td data-col-key="status" style="min-width:260px">'+timeline+'</td>' +
      '<td class="num" data-col-key="tracking" style="font-size:11px;color:var(--text3)">' + (r.tracking ? '<span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap">' + kjrEscape(r.tracking) + '<button class="btn-copy-track" onclick="kjrCopyTracking(this,' + kjrInlineArg(r.tracking) + ')" title="Copy tracking number"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button></span>' : '') + '</td>' +
      declaredCell +
      '<td class="num" data-col-key="priceUsd">'+fmtUsd(r.priceUsd)+'</td>' +
      '<td class="num" data-col-key="freightSgd">' +
        '<input class="kjr-inline-input" type="number" step="0.01" min="0" value="' + (kjrNum(r.freightSgd) > 0 ? Math.round(kjrNum(r.freightSgd)) : '') + '" placeholder="-" onchange="kjrEbayInlineEdit(' + kjrInlineArg(r.id) + ',\'freightSgd\',this.value)">' +
      '</td>' +
      sgdCell +
      updatedCell +
      '<td data-col-key="actions" style="white-space:nowrap"><span class="kjr-row-actions" style="display:inline-flex;align-items:center;gap:4px">' +
        '<button class="btn btn-ghost btn-sm" onclick="kjrOpenEbayModal(' + kjrInlineArg(r.id) + ')">Edit</button>' +
        '<button class="btn btn-ghost btn-sm kjr-del-x" onclick="kjrDeleteRow(\'ebayPurchases\',' + kjrInlineArg(r.id) + ')" title="Delete" aria-label="Delete">×</button>' +
      '</span></td>' +
      '</tr>';
  };
  let body = active.map(r => rowHtml(r, false)).join('');
  if (active.length === 0 && inactive.length === 0) {
    body = kjrInvEmptyRow(rows.length > 0
      ? { colspan: 11, filtered: true }
      : { colspan: 11, filtered: false, icon: '📮', title: 'No eBay purchases yet',
          sub: 'Track eBay buys through the Buyandship pipeline, from Paid to Completed.',
          ctaLabel: '+ Add Purchase', ctaAction: 'kjrOpenEbayModal()' });
  } else if (active.length === 0) {
    body = kjrInvEmptyRow({ colspan: 11, filtered: false, icon: '📮', title: 'Nothing In Transit',
      sub: 'All eBay purchases are Completed or Cancelled. Expand Completed below to see them.',
      ctaLabel: '+ Add Purchase', ctaAction: 'kjrOpenEbayModal()' });
  }
  body += kjrSoldToggleRow('ebayPurchases', inactive.length, 11);
  if (_kjrSoldOpen.ebayPurchases) body += inactive.map(r => rowHtml(r, true)).join('');
  document.getElementById('kjr-ebay-body').innerHTML = body;
  _kjrEbayUpdateBulkBar();
  _kjrApplyEbayColVisibility();
  if (typeof _kjrApplyEbayColOrder === 'function') _kjrApplyEbayColOrder();
  if (typeof _kjrEbayAttachHeaderDrag === 'function') _kjrEbayAttachHeaderDrag();
  if (typeof updateFiltersBadge === 'function') updateFiltersBadge('ebay');
}

function kjrCopyTracking(btn, text) {
  navigator.clipboard.writeText(text).then(() => {
    const orig = btn.innerHTML;
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5" width="13" height="13"><polyline points="20 6 9 17 4 12"/></svg>';
    setTimeout(() => { btn.innerHTML = orig; }, 1200);
    toast('Tracking number copied');
  });
}

function kjrToggleDeclared(id) {
  const row = (DB.ebayPurchases || []).find(r => r.id === id);
  if (!row) return;
  const cycle = { '': 'Yes', 'Yes': 'No', 'No': 'Yes', 'N/A': 'Yes' };
  const next = cycle[(row.declared || '')] || 'Yes';
  updateField('ebayPurchases', id, 'declared', next);
  renderEbayPurchases();
}

// ═════════════ eBay pipeline timeline (status dots) ═════════════
// Pure helpers used by the row builder. CSS lives in a one-shot style tag
// below so the visual matches the rest of the kjr-table look.
(function _injectEbayTimelineCss(){
  if (document.getElementById('eb-tl-style')) return;
  const s = document.createElement('style');
  s.id = 'eb-tl-style';
  s.textContent = `
    .eb-tl{display:inline-flex;align-items:center;gap:0}
    .eb-tl-dot{width:18px;height:18px;border-radius:50%;border:1.5px solid var(--border2);background:var(--bg2);color:transparent;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:10px;line-height:1;padding:0;transition:transform 0.1s,background 0.15s,border-color 0.15s,color 0.15s}
    .eb-tl-dot:hover{transform:scale(1.18)}
    .eb-tl-dot.eb-tl-done{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
    .eb-tl-dot.eb-tl-now{background:var(--accent-soft);border-color:var(--accent);color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
    .eb-tl-dot.eb-tl-todo{background:var(--bg3);border-color:var(--border2);color:transparent}
    .eb-tl-conn{display:inline-block;width:14px;height:2px;background:var(--border2);margin:0}
    .eb-tl-conn-done{background:var(--accent)}
    .eb-tl-label{font-size:10px;color:var(--text3);text-align:center;margin-top:3px;text-transform:none;font-weight:500;letter-spacing:0}
    .eb-tl-cancel{font-size:11px;color:var(--text3);font-style:italic;text-align:center}
    .btn-copy-track{background:none;border:none;cursor:pointer;padding:0 0 0 4px;font-size:12px;opacity:0.5;vertical-align:middle;line-height:1;transition:opacity 0.12s}
    .btn-copy-track:hover{opacity:1}
  `;
  document.head.appendChild(s);
})();

// Set a row's status to ANY pipeline step. Hitting "Completed" still opens
// the confirmation modal (no auto-push). Bumps lastUpdated so the freshness
// chip stays accurate.
function kjrEbaySetStatus(id, newStatus){
  const p = (DB.ebayPurchases||[]).find(r => r.id === id);
  if (!p) return;
  if (typeof kjrDealerWriteGuard === 'function' && kjrDealerWriteGuard('ebayPurchases', p, 'edit')) return;
  if (newStatus === 'Completed') return kjrOpenCompleteModal(id);
  p.status = newStatus;
  p.lastUpdated = Date.now();
  markDirty('ebayPurchases', p.id);
  saveData();
  renderEbayPurchases();
  toast && toast('Status: ' + newStatus);
}

// Recovery action for rows with unrecognised status values (e.g. legacy
// imports that didn't get migrated). Drops them back to the start of the
// pipeline so the user can advance from there.
async function kjrEbayResetToPaid(id){
  const p = (DB.ebayPurchases||[]).find(r => r.id === id);
  if (!p) return;
  if (typeof kjrDealerWriteGuard === 'function' && kjrDealerWriteGuard('ebayPurchases', p, 'edit')) return;
  if (!await kjrConfirm('Reset "'+ esc(p.product||p.tracking||p.id) +'" to "Paid"?\n\nIts current status "'+ esc(p.status||'(blank)') +'" isn\'t in the pipeline.', {ok:'Reset to Paid'})) return;
  p.status = 'Paid';
  p.lastUpdated = Date.now();
  markDirty('ebayPurchases', p.id);
  saveData();
  renderEbayPurchases();
}

// ═════════════ eBay inline edit / bulk select / column toggle ═════════════

// Set of selected eBay row IDs (lives only in memory; no need to persist).
const _kjrEbaySel = new Set();
function kjrEbayToggleRow(id, checked){
  if (checked) _kjrEbaySel.add(id); else _kjrEbaySel.delete(id);
  _kjrEbayUpdateBulkBar();
  document.querySelectorAll('#kjr-ebay-body tr[data-id="'+id+'"]').forEach(tr => {
    tr.style.background = checked ? 'var(--accent-soft)' : '';
  });
}
function kjrEbayToggleAll(checked){
  document.querySelectorAll('#kjr-ebay-body tr[data-id]').forEach(tr => {
    const id = tr.dataset.id;
    if (!id) return;
    if (checked) _kjrEbaySel.add(id); else _kjrEbaySel.delete(id);
    const cb = tr.querySelector('input.row-cb');
    if (cb) cb.checked = checked;
    tr.style.background = checked ? 'var(--accent-soft)' : '';
  });
  _kjrEbayUpdateBulkBar();
}
function kjrEbaySelectAllVisible(){ kjrEbayToggleAll(true); }
function kjrEbayClearSelection(){
  _kjrEbaySel.clear();
  const ck = document.getElementById('cb-all-ebay');
  if (ck) ck.checked = false;
  document.querySelectorAll('#kjr-ebay-body tr[data-id]').forEach(tr => {
    const cb = tr.querySelector('input.row-cb');
    if (cb) cb.checked = false;
    tr.style.background = '';
  });
  _kjrEbayUpdateBulkBar();
  // The bar hides now. If its Clear button had keyboard focus, the page heading takes it.
  _kjrEbayBulkBarFocus();
}
function _kjrEbayUpdateBulkBar(){
  const bar = document.getElementById('bulk-bar-ebay');
  const count = document.getElementById('bulk-count-ebay');
  if (!bar || !count) return;
  if (_kjrEbaySel.size > 0) { bar.classList.add('show'); count.textContent = _kjrEbaySel.size + ' selected'; }
  else { bar.classList.remove('show'); }
}
// The eBay bar hides with the selection, like the Singles, Slabs and Sales bars, so Clear and Move to next status can leave keyboard
// focus on a button that is no longer shown. kjrBulkBarFocusRescue (below) hands it to the page heading. It stands aside while a
// dialog is open: Move to next status can open the completion modal, and a dialog's focus must win. (A browser gives the match
// open true. The check reads open !== false only so a document stub that answers every selector with a closed element is not
// taken for an open dialog.)
function _kjrEbayBulkBarFocus(){
  const dlg = document.querySelector('dialog[open]');
  if (dlg && dlg.open !== false) return false;
  return kjrBulkBarFocusRescue('ebay');
}
function kjrEbayBulkAdvanceSelected(){
  if (_kjrEbaySel.size === 0) { toast && toast('Nothing selected'); return; }
  const ids = [..._kjrEbaySel];
  _kjrEbaySel.clear();
  kjrEbayBulkAdvance(ids);
}

// Inline editing on the freight column. Saves immediately, marks dirty for
// cloud sync, recomputes the total SGD (so the next cell updates on next
// render), then re-renders the table.
function kjrEbayInlineEdit(id, field, value){
  const p = (DB.ebayPurchases || []).find(r => r.id === id);
  if (!p) return;
  if (typeof kjrDealerWriteGuard === 'function' && kjrDealerWriteGuard('ebayPurchases', p, 'edit')) return;
  const labels = { freightSgd: 'Freight', priceUsd: 'USD price', totalSgd: 'Total SGD' };
  if (!Object.prototype.hasOwnProperty.call(labels, field)) return false;
  // A cleared optional amount remains blank, as before. Every nonblank input
  // must parse in full; an explicit zero is a real amount, not a missing value.
  const parsed = kjrParseNonNegativeNumber(value, { label: labels[field], allowBlank: true, blankValue: '' });
  if (!parsed.ok) { toast(parsed.reason); return false; }
  const next = { ...p, [field]: parsed.value };
  // If the user is editing the total SGD field directly inline, that's an
  // explicit manual override - flag it so freight/price edits stop clobbering it.
  if (field === 'totalSgd') next.totalSgdManual = true;
  // Auto-recompute totalSgd from priceUsd + new freight, but never when the
  // user has set totalSgd manually (modal or inline), and never from a blank
  // freight, which would otherwise wipe the total.
  if (field === 'freightSgd' && !next.totalSgdManual && !parsed.blank && typeof kjrEbayComputeSgd === 'function') {
    const c = kjrEbayComputeSgd(next.priceUsd, next.freightSgd, '');
    if (!Number.isFinite(c.computed) || c.computed < 0) {
      toast('Total SGD must be a finite number at or above 0');
      return false;
    }
    next.totalSgd = c.computed;
  }
  const before = _captureModalSaveState();
  if (!before) { toast('This edit could not be saved safely. Try again.', 6000, true); return false; }
  next.lastUpdated = Date.now();
  const cachePayload = {};
  for (const key of _MODAL_CACHE_KEYS) {
    cachePayload[key] = key === 'ebayPurchases'
      ? DB[key].map(row => row.id === id ? next : row)
      : DB[key];
  }
  let saved = false;
  try {
    snapshotForUndo();
    Object.assign(p, next);
    markDirty('ebayPurchases', p.id);
    const token = _dirtyRevisions.ebayPurchases.get(p.id);
    const durableEdit = _readDirtyV2Markers().some(marker => marker.table === 'ebayPurchases' &&
      marker.id === p.id && marker.token === token && marker.rowJson === JSON.stringify(p));
    saved = durableEdit && saveData({ cachePayload }) &&
      localStorage.getItem(STORAGE_KEY) === _storageJson(cachePayload);
  } catch (_) { saved = false; }
  if (!saved) {
    _restoreModalSaveState(before, cachePayload);
    // markDirty may have retired this tab's previous recovery marker. Restore
    // its exact bytes when rolling back, without replacing another tab's data.
    for (const [key, raw] of before.dirtyMarkerRaws) {
      if (!key.startsWith(DIRTY_V2_PREFIX + _dirtyTabId + ':')) continue;
      try { if (localStorage.getItem(key) === null) localStorage.setItem(key, raw); } catch (_) {}
    }
    toast('This edit could not be saved locally. Free storage and try again.', 6000, true);
    return false;
  }
  renderEbayPurchases();
  return true;
}

// Column visibility - persisted to localStorage so it survives reloads.
const EBAY_COL_KEY = 'pokeinv_ebay_col_vis';
const EBAY_COL_LABELS = {
  date: 'Date', product: 'Product', status: 'Pipeline', tracking: 'Tracking',
  declared: 'Declared', priceUsd: 'USD', freightSgd: 'Freight', totalSgd: 'SGD All-In',
  lastUpdated: 'Updated', actions: 'Actions'
};
function _kjrEbayLoadColVis(){
  try { return Object.assign({}, JSON.parse(localStorage.getItem(EBAY_COL_KEY) || '{}')); } catch(e) { return {}; }
}
function _kjrEbaySaveColVis(map){
  // Column visibility preference only. Failure means it resets to default next reload.
  try { localStorage.setItem(EBAY_COL_KEY, JSON.stringify(map)); } catch(e) { console.warn('[ebay] column visibility save failed:', e); }
}
function _kjrApplyEbayColVisibility(){
  const vis = _kjrEbayLoadColVis();
  // _cb and actions are always visible. Apply hidden state to every cell.
  Object.keys(EBAY_COL_LABELS).forEach(key => {
    if (key === 'actions') return;
    const hide = vis[key] === false;
    document.querySelectorAll('#kjr-ebay-table [data-col-key="'+key+'"]').forEach(el => {
      el.style.display = hide ? 'none' : '';
    });
  });
}
function _kjrEbayBuildColMenu(){
  const dd = document.getElementById('ctd-ebay');
  if (!dd) return;
  const vis = _kjrEbayLoadColVis();
  const order = _kjrEbayLoadColOrder();
  // Render in the persisted order (not object-declaration order) so the ↑/↓
  // buttons and on-screen order agree; _cb and actions aren't toggleable here.
  const keys = order.filter(k => k !== 'actions' && k !== '_cb' && EBAY_COL_LABELS[k]);
  dd.innerHTML = keys.map((key, i) => {
    const label = EBAY_COL_LABELS[key];
    const shown = vis[key] !== false;
    return '<label class="col-toggle-item' + (shown ? ' checked' : '') + '">' +
      '<input type="checkbox" ' + (shown ? 'checked' : '') + ' onchange="kjrEbaySetColVisible(\''+key+'\',this.checked)">' +
      '<span style="flex:1">'+label+'</span>' +
      '<button type="button" class="btn btn-ghost btn-sm col-order-btn" style="padding:2px 6px;font-size:11px" title="Move up" onclick="event.stopPropagation();kjrEbayColMoveStep(\''+key+'\',-1)"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
      '<button type="button" class="btn btn-ghost btn-sm col-order-btn" style="padding:2px 6px;font-size:11px" title="Move down" onclick="event.stopPropagation();kjrEbayColMoveStep(\''+key+'\',1)"' + (i === keys.length-1 ? ' disabled' : '') + '>↓</button>' +
      '</label>';
  }).join('');
}
function kjrEbayToggleColMenu(){
  const wrap = document.getElementById('ctw-ebay');
  if (!wrap) return;
  // Close other column menus
  document.querySelectorAll('.col-toggle-wrap.open').forEach(w => { if (w !== wrap) w.classList.remove('open'); });
  wrap.classList.toggle('open');
  if (wrap.classList.contains('open')) _kjrEbayBuildColMenu();
}
kjrEbayToggleColMenu._rebuild = _kjrEbayBuildColMenu;
function kjrEbaySetColVisible(key, visible){
  const vis = _kjrEbayLoadColVis();
  vis[key] = !!visible;
  _kjrEbaySaveColVis(vis);
  _kjrApplyEbayColVisibility();
}
document.addEventListener('click', e => {
  if (!e.target.closest('#ctw-ebay')) {
    const w = document.getElementById('ctw-ebay');
    if (w) w.classList.remove('open');
  }
});

// ── Generic kjr-table column ORDER (drag-to-reorder) ───────────────────
// Used by ETBs / Booster Boxes / Booster Packs. Each table is referenced
// by its dbKey ('etbs' / 'boosterBoxes' / 'boosterPacks') and has:
//   • a <table id="…"> whose thead + tbody cells carry data-col-key="…"
//   • a default ordered list of keys (must match the keys in the markup)
//   • a set of locked keys that can't be reordered
// The order survives reloads via localStorage.
const _KJR_GENERIC_TABLES = {
  etbs:         { tableId: 'kjr-etb-table', lsKey: 'pokeinv_etbs_col_order',
                  defaultOrder: ['status','product','totalPrice','marketPrice','carousellPrice','condition','date','actions'],
                  locked: new Set(['actions']) },
  boosterBoxes: { tableId: 'kjr-bb-table',  lsKey: 'pokeinv_bb_col_order',
                  defaultOrder: ['date','product','unitPrice','qty','totalPrice','marketPrice','carousellPrice','status','notes','actions'],
                  locked: new Set(['actions']) },
  boosterPacks: { tableId: 'kjr-bp-table',  lsKey: 'pokeinv_bp_col_order',
                  defaultOrder: ['date','product','unitPrice','qty','totalPrice','marketPrice','carousellPrice','status','notes','actions'],
                  locked: new Set(['actions']) },
};
function _kjrColLoad(tbl){
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg) return [];
  try {
    const saved = JSON.parse(localStorage.getItem(cfg.lsKey) || 'null');
    if (!Array.isArray(saved)) return [...cfg.defaultOrder];
    // Graceful merge across schema changes (see initColOrder fix).
    const valid   = saved.filter(k => cfg.defaultOrder.includes(k));
    const missing = cfg.defaultOrder.filter(k => !valid.includes(k));
    return [...valid, ...missing];
  } catch(e) { return [...cfg.defaultOrder]; }
}
function _kjrColSave(tbl, order){
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg) return;
  // Column order preference only. Failure means it resets to default next reload.
  try { localStorage.setItem(cfg.lsKey, JSON.stringify(order)); } catch(e) { console.warn('[' + tbl + '] column order save failed:', e); }
}
function _kjrColApply(tbl){
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg) return;
  const tableEl = document.getElementById(cfg.tableId); if (!tableEl) return;
  const order = _kjrColLoad(tbl);
  tableEl.querySelectorAll('thead tr, tbody tr').forEach(row => {
    const cells = Array.from(row.cells);
    if (!cells.length) return;
    const byKey = {};
    cells.forEach(c => { if (c.dataset.colKey) byKey[c.dataset.colKey] = c; });
    const desired = order.filter(k => byKey[k]);
    if (!desired.length) return;
    // Skip if already in the right order (avoid disturbing focused inputs).
    const cur = cells.map(c => c.dataset.colKey).filter(k => order.includes(k));
    if (desired.join(',') === cur.join(',')) return;
    desired.forEach(k => row.appendChild(byKey[k]));
  });
}
// Reorder + persist for the generic kjr tables (ETB/BB/BP). Shared by the
// header drag-drop path and the tap up/down buttons in the Columns menu.
function _kjrColMove(tbl, fromKey, toKey){
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg) return;
  if (fromKey === toKey || cfg.locked.has(fromKey) || cfg.locked.has(toKey)) return;
  const order = _kjrColLoad(tbl);
  const fi = order.indexOf(fromKey);
  if (fi < 0) return;
  order.splice(fi, 1);
  const ti = order.indexOf(toKey);
  if (ti < 0) return;
  order.splice(ti, 0, fromKey);
  _kjrColSave(tbl, order);
  _kjrColApply(tbl);
}
// Tap-based one-slot move, for touch users who can't drag. dir is -1 (up/left)
// or +1 (down/right) in column order.
function kjrColMoveStep(tbl, key, dir){
  // Splice the order directly rather than delegating to _kjrColMove: that
  // helper inserts BEFORE its target, which makes "move down one" a no-op
  // (remove key, insert before the element that just shifted into its slot).
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg || cfg.locked.has(key)) return;
  const order = _kjrColLoad(tbl);
  const idx = order.indexOf(key);
  const t = idx + dir;
  if (idx < 0 || t < 0 || t >= order.length) return;
  if (cfg.locked.has(order[t])) return; // never hop across a locked column (actions stays last)
  order.splice(idx, 1);
  order.splice(t, 0, key);
  _kjrColSave(tbl, order);
  _kjrColApply(tbl);
  // Refresh the open Columns menu (if any) so the new order is reflected.
  if (typeof _kjrColBuildMenu === 'function') _kjrColBuildMenu(tbl);
}

// Columns dropdown for the generic kjr tables (ETBs / Booster Boxes / Packs).
// Reorder-only: visibility is handled by the responsive tiers, so unlike the
// Singles/Slabs/Sales menu there are no checkboxes, just up/down movers.
// Labels come from the live thead so they can never drift from the markup.
// Touch-first: this is the tap fallback the header drag-and-drop lacks.
function _kjrColBuildMenu(tbl){
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg) return;
  const dd = document.getElementById('kjr-ctd-' + tbl); if (!dd) return;
  const tableEl = document.getElementById(cfg.tableId); if (!tableEl) return;
  const labels = {};
  // First header row only - the filter row beneath it also carries
  // data-col-key cells (for reorder alignment) but has no label text.
  tableEl.querySelectorAll('thead tr:first-child th[data-col-key]').forEach(th => { labels[th.dataset.colKey] = th.textContent.trim() || th.dataset.colKey; });
  const order = _kjrColLoad(tbl);

  // Find first and last reorderable columns
  let firstReorderableKey = null, lastReorderableKey = null;
  for (let i = 0; i < order.length; i++) {
    if (!cfg.locked.has(order[i])) {
      if (firstReorderableKey === null) firstReorderableKey = order[i];
      lastReorderableKey = order[i];
    }
  }

  dd.innerHTML = order.map(key => {
    const locked = cfg.locked.has(key);
    return '<div class="col-toggle-item">' +
      '<span style="flex:1">' + kjrEscape(labels[key] || key) + '</span>' +
      (locked ? '<span style="font-size:11px;color:var(--text3)">fixed</span>' :
        '<button type="button" class="btn btn-ghost btn-sm" style="padding:2px 8px;font-size:11px" title="Move up" onclick="event.stopPropagation();kjrColMoveStep(\'' + tbl + '\',\'' + key + '\',-1)"' + (key === firstReorderableKey ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" style="padding:2px 8px;font-size:11px" title="Move down" onclick="event.stopPropagation();kjrColMoveStep(\'' + tbl + '\',\'' + key + '\',1)"' + (key === lastReorderableKey ? ' disabled' : '') + '>↓</button>') +
      '</div>';
  }).join('');
}
function kjrToggleColMenu(tbl){
  const wrap = document.getElementById('kjr-ctw-' + tbl); if (!wrap) return;
  const opening = !wrap.classList.contains('open');
  document.querySelectorAll('.col-toggle-wrap.open').forEach(w => w.classList.remove('open'));
  if (opening) { _kjrColBuildMenu(tbl); wrap.classList.add('open'); }
}
function _kjrColAttach(tbl){
  const cfg = _KJR_GENERIC_TABLES[tbl]; if (!cfg) return;
  const tableEl = document.getElementById(cfg.tableId); if (!tableEl) return;
  const headerRow = tableEl.querySelector('thead tr:first-child');
  if (!headerRow) return;
  Array.from(headerRow.cells).forEach(th => {
    const key = th.dataset.colKey;
    if (!key || cfg.locked.has(key)) return;
    if (th._kjrColWired) return;
    th._kjrColWired = true;
    th.classList.add('col-draggable');
    th.draggable = true;
    th.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', key);
      e.dataTransfer.effectAllowed = 'move';
    });
    th.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      headerRow.querySelectorAll('th').forEach(el => el.classList.remove('col-drag-over'));
      th.classList.add('col-drag-over');
    });
    th.addEventListener('dragleave', () => th.classList.remove('col-drag-over'));
    th.addEventListener('drop', e => {
      e.preventDefault();
      headerRow.querySelectorAll('th').forEach(el => el.classList.remove('col-drag-over'));
      const fromKey = e.dataTransfer.getData('text/plain');
      const toKey = th.dataset.colKey;
      _kjrColMove(tbl, fromKey, toKey);
    });
  });
}

// ── eBay column ORDER (drag-to-reorder) ────────────────────────────────
const EBAY_COL_ORDER_KEY = 'pokeinv_ebay_col_order';
const EBAY_DEFAULT_COL_ORDER = ['_cb','date','product','status','tracking','declared','priceUsd','freightSgd','totalSgd','lastUpdated','actions'];
function _kjrEbayLoadColOrder(){
  try {
    const saved = JSON.parse(localStorage.getItem(EBAY_COL_ORDER_KEY) || 'null');
    if (!Array.isArray(saved)) return [...EBAY_DEFAULT_COL_ORDER];
    // Same graceful merge as singles/slabs/sales: keep saved positions for
    // known keys, append any new ones at the end, drop stale ones. Avoids
    // wiping the user's saved order whenever a column is added to the
    // table (was an exact-superset check before).
    const valid   = saved.filter(k => EBAY_DEFAULT_COL_ORDER.includes(k));
    const missing = EBAY_DEFAULT_COL_ORDER.filter(k => !valid.includes(k));
    return [...valid, ...missing];
  } catch(e) { console.warn('[ebay] column order load failed:', e); }
  return [...EBAY_DEFAULT_COL_ORDER];
}
function _kjrEbaySaveColOrder(order){
  // Column order preference only. Failure means it resets to default next reload.
  try { localStorage.setItem(EBAY_COL_ORDER_KEY, JSON.stringify(order)); } catch(e) { console.warn('[ebay] column order save failed:', e); }
}
function _kjrApplyEbayColOrder(){
  const tbl = document.getElementById('kjr-ebay-table');
  if (!tbl) return;
  const order = _kjrEbayLoadColOrder();
  tbl.querySelectorAll('thead tr, tbody tr').forEach(row => {
    const cells = Array.from(row.cells);
    if (!cells.length) return;
    const byKey = {};
    cells.forEach(c => { if (c.dataset.colKey) byKey[c.dataset.colKey] = c; });
    const ordered = order.filter(k => byKey[k]);
    // Only reorder if there's actual difference to avoid disrupting focused inputs
    const cur = cells.map(c => c.dataset.colKey).filter(k => order.includes(k));
    if (ordered.join(',') === cur.join(',')) return;
    ordered.forEach(k => row.appendChild(byKey[k]));
  });
}
// Reorder + persist for the eBay table. Shared by the header drag-drop path
// and the tap up/down buttons in the Columns menu.
function _kjrEbayColMove(fromKey, toKey){
  if (fromKey === toKey) return;
  const order = _kjrEbayLoadColOrder();
  const fi = order.indexOf(fromKey), ti = order.indexOf(toKey);
  if (fi < 0 || ti < 0) return;
  order.splice(fi, 1);
  const newTi = order.indexOf(toKey);
  order.splice(newTi, 0, fromKey);
  _kjrEbaySaveColOrder(order);
  _kjrApplyEbayColOrder();
}
// Tap-based one-slot move for touch users. dir is -1 (left/up) or +1 (right/down).
function kjrEbayColMoveStep(key, dir){
  const order = _kjrEbayLoadColOrder();
  const idx = order.indexOf(key);
  if (idx < 0) return;
  const targetIdx = idx + dir;
  if (targetIdx < 0 || targetIdx >= order.length) return;
  _kjrEbayColMove(key, order[targetIdx]);
  kjrEbayToggleColMenu._rebuild && kjrEbayToggleColMenu._rebuild();
}
function _kjrEbayAttachHeaderDrag(){
  const tbl = document.getElementById('kjr-ebay-table');
  if (!tbl) return;
  const headerRow = tbl.querySelector('thead tr:first-child');
  if (!headerRow) return;
  const LOCKED = new Set(['_cb','status','actions']);
  Array.from(headerRow.cells).forEach(th => {
    const key = th.dataset.colKey;
    if (!key || LOCKED.has(key)) return;
    // Skip if already wired (avoid duplicate listeners on re-render)
    if (th._ebayDragWired) return;
    th._ebayDragWired = true;
    th.classList.add('col-draggable');
    th.draggable = true;
    th.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', th.dataset.colKey);
      e.dataTransfer.effectAllowed = 'move';
    });
    th.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      headerRow.querySelectorAll('th').forEach(el => el.classList.remove('col-drag-over'));
      th.classList.add('col-drag-over');
    });
    th.addEventListener('dragleave', () => th.classList.remove('col-drag-over'));
    th.addEventListener('drop', e => {
      e.preventDefault();
      headerRow.querySelectorAll('th').forEach(el => el.classList.remove('col-drag-over'));
      const fromKey = e.dataTransfer.getData('text/plain');
      const toKey = th.dataset.colKey;
      _kjrEbayColMove(fromKey, toKey);
    });
  });
}

// CSS for the inline input - matches Singles/Slabs price inputs.
(function _kjrInjectInlineCss(){
  if (document.getElementById('kjr-inline-style')) return;
  const s = document.createElement('style');
  s.id = 'kjr-inline-style';
  s.textContent = '.kjr-inline-input{width:70px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:center;padding:2px 4px;border-radius:3px}.kjr-inline-input:focus{outline:none;background:var(--bg3);border:1px solid var(--accent)}.kjr-inline-input::-webkit-outer-spin-button,.kjr-inline-input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}.kjr-inline-input[type=number]{-moz-appearance:textfield}';
  document.head.appendChild(s);
})();

// ═════════════ Recently-added pinning (cross-table) ═════════════
// When a row is added (Quick Entry, Add Card, Add Slab, eBay completion…),
// pin it to the top of its table until the next page load. Survives
// re-renders within the same session via in-memory Set.
const _kjrRecentAdds = { singles: new Set(), slabs: new Set(), sales: new Set(),
                         etbs: new Set(), boosterBoxes: new Set(),
                         boosterPacks: new Set(), ebayPurchases: new Set() };
function _pinRecentlyAdded(table, id){
  if (_kjrRecentAdds[table]) _kjrRecentAdds[table].add(id);
}
function _isRecentlyAdded(table, id){
  return _kjrRecentAdds[table] && _kjrRecentAdds[table].has(id);
}
// Creation metadata owns row position across tabs and reloads. Keep this
// compatibility hook for callers that mark a row as recent, but do not let a
// tab-local Set reorder rows ahead of a newer row received from another tab.
function _pinRecentsToTop(items, table){
  return items;
}

// ═════════════ eBay completion confirmation modal ═════════════
// Each eBay row represents one purchase, but a real-world transaction can
// involve multiple physical items (e.g. 1 raw + 1 PSA 10 slab in one
// Buyandship consolidation). When the user advances a row to "Completed",
// we open this modal to let them split the cost across 1..N inventory
// items. Nothing pushes to inventory without explicit confirmation.

// Holds the row being completed + the pending split items. Single-row mode
// for now; bulk completion calls this once per row.
let _kjrCompleteCtx = null;

function _kjrCompletionWriteBlocked(p) {
  if (!p) { toast('This purchase was removed. Close this form and check Trash.'); return true; }
  if (p.status === 'Completed') { toast('This purchase is already completed. No more inventory was created.'); return true; }
  if (kjrDealerWriteGuard('ebayPurchases', p, 'complete')) return true;
  const pending = _pendingMutationRowKeys();
  if (pending === null) {
    toastError('Completion is paused until the pending sync queue is repaired.');
    return true;
  }
  if (pending.has('ebay_purchases/' + p.id)) {
    toast('This purchase has a pending sync transaction. Sync it before completing it.');
    return true;
  }
  return false;
}

// Keep the purchase reviewed at open time pinned across storage events and
// confirmation dialogs. Adopting a newer CAS version here could complete the
// same physical purchase twice, even though both writes pass server CAS.
function _kjrReviewedCompletionRow(ctx) {
  if (ctx !== _kjrCompleteCtx) return null;
  const p = DB.ebayPurchases.find(r => r.id === ctx.rowId);
  if (_kjrCompletionWriteBlocked(p)) return null;
  const cache = _readModalCache();
  if (!cache) {
    toastError('This purchase could not be verified from local storage. Your allocation remains in this form. Try again after storage is available.');
    return null;
  }
  const cached = cache.ebayPurchases.find(r => r.id === ctx.rowId);
  if (!_modalEditRowMatchesContext(p, ctx.review, ctx.rowId) ||
      !_modalEditRowMatchesContext(cached, ctx.review, ctx.rowId)) {
    toast('This purchase changed after you opened it. Your allocation remains in this form. Close and reopen it to review the latest purchase before completing it.', 6000, true);
    return null;
  }
  return p;
}

function kjrEbayPipelineIndex(status){
  return KJR_EBAY_PIPELINE.indexOf(status);
}
function kjrEbayNextStatus(status){
  const i = kjrEbayPipelineIndex(status);
  if (i < 0 || i >= KJR_EBAY_PIPELINE.length - 1) return null; // already terminal
  return KJR_EBAY_PIPELINE[i+1];
}

// Entry point used by inline buttons & bulk action. If the row is not yet at
// "Completed", just advance to the next status in the pipeline. If advancing
// would land on "Completed", open the confirmation modal first.
function kjrEbayAdvance(id){
  const p = DB.ebayPurchases.find(r => r.id === id);
  if (!p) return;
  const next = kjrEbayNextStatus(p.status);
  if (!next) { toast && toast('Row already at end of pipeline'); return; }
  if (next === 'Completed') return kjrOpenCompleteModal(id);
  p.status = next;
  p.lastUpdated = Date.now();
  markDirty('ebayPurchases', p.id);
  saveData();
  renderEbayPurchases();
  toast && toast('Moved → ' + next);
}

// Bulk: advance every selected row by ONE step. Rows whose next step is
// "Completed" are queued for the confirmation modal (one at a time).
let _kjrCompleteQueue = [];
function kjrEbayBulkAdvance(ids){
  if (!ids || !ids.length) return;
  let pipelineMoved = 0;
  const completeIds = [];
  ids.forEach(id => {
    const p = DB.ebayPurchases.find(r => r.id === id);
    if (!p) return;
    const next = kjrEbayNextStatus(p.status);
    if (!next) return; // terminal - skip
    if (next === 'Completed') { completeIds.push(id); return; }
    p.status = next;
    p.lastUpdated = Date.now();
    markDirty('ebayPurchases', p.id);
    pipelineMoved++;
  });
  if (pipelineMoved) saveData();
  renderEbayPurchases();
  // The redraw hid the bar (the selection was cleared first). If Move to next status had keyboard focus, the page heading takes
  // it now, before any completion modal opens, so that modal's own focus wins and hands focus back to the heading when it closes.
  _kjrEbayBulkBarFocus();
  if (pipelineMoved) toast && toast('Advanced ' + pipelineMoved + ' row(s)');
  // Drain the completion queue one row at a time.
  _kjrCompleteQueue = completeIds.slice();
  if (_kjrCompleteQueue.length) kjrOpenCompleteModal(_kjrCompleteQueue.shift());
}

// Open the confirmation modal for one row. The modal:
//   • shows the eBay row's metadata (product, tracking, total SGD)
//   • lets the user split the total cost across 1..N inventory items
//   • each item picks a target table (singles/slabs/etbs/bb/packs) and a name
//   • on confirm, pushes every item into the chosen tables, marks the row
//     Completed and saves.
function kjrOpenCompleteModal(id){
  const p = DB.ebayPurchases.find(r => r.id === id);
  if (_kjrCompletionWriteBlocked(p)) return;
  // Authoritative SGD cost for this transaction
  const enteredTotal = kjrParseNonNegativeNumber(p.totalSgd, { allowBlank: true });
  const sgdCost = enteredTotal.ok && !enteredTotal.blank ? enteredTotal.value
    : (usdToSgd(kjrNum(p.priceUsd)) + kjrNum(p.freightSgd));
  const productRaw = p.product || '';

  // ── Multi-item detection ────────────────────────────────────────────────
  // If the Product field contains multiple items with USD prices (e.g.
  // "Jirachi XY67a $82.95 and Gyarados 21 $20"), split the SGD total across
  // them proportionally to the per-item USD prices so freight is shared
  // fairly. Each item gets its own auto-detected target table.
  const multi = (typeof kjrParseMultiItemProduct === 'function') ? kjrParseMultiItemProduct(productRaw) : [];
  let items;
  if (multi.length >= 2) {
    const totalUsd = multi.reduce((s,i) => s + (i.usdPrice || 0), 0);
    // First pass: proportional SGD costs based on USD share.
    items = multi.map(it => ({
      table: (typeof kjrDetectTargetTable === 'function') ? kjrDetectTargetTable(it.name) : 'singles',
      name:  it.name,
      cost:  totalUsd > 0
        ? +((it.usdPrice / totalUsd) * sgdCost).toFixed(2)
        : +(sgdCost / multi.length).toFixed(2)
    }));
    // Second pass: any rounding drift (e.g. two 0.33 splits of 1.00 leaving
    // 0.01 unallocated) collapses into the final item so the allocation
    // sums to sgdCost exactly. Without this the over/under warning fires on
    // every multi-item transaction.
    const allocOther = items.slice(0, -1).reduce((s,r) => s + r.cost, 0);
    items[items.length - 1].cost = +(sgdCost - allocOther).toFixed(2);
  } else {
    // Single-item path - smart-parse the product line so slab metadata
    // (grader / grade / cert#) and singles metadata (language / condition /
    // set) auto-fill on push-to-inventory. Without this the entire raw
    // string lands in the Card column (the original Serperior bug).
    const parsed = (typeof parseSmartLine === 'function') ? parseSmartLine(productRaw) : null;
    let initTable = p.targetTable;
    if (!initTable) {
      initTable = (typeof kjrDetectTargetTable === 'function')
        ? kjrDetectTargetTable(productRaw)
        : ((parsed && parsed.type === 'slab') ? 'slabs' : 'singles');
    }
    items = [{
      table:    initTable,
      name:     productRaw,
      cost:     +sgdCost.toFixed(2),
      // Pre-fill language/condition ONLY when actually found in the text.
      // Pre-filling the EN default would override a language the user later
      // types into the name. Empty = "Auto", which keeps name-syncing alive.
      language: ((initTable === 'singles' || initTable === 'slabs') && parsed && parsed.languageExplicit) ? parsed.language : '',
      condition: (initTable === 'singles' && parsed && parsed.conditionExplicit) ? parsed.condition : '',
    }];
  }

  _kjrCompleteCtx = { rowId: id, sgdCost, items, review: {
    id: p.id,
    expectedVersion: Number.isSafeInteger(p._serverVersion) ? p._serverVersion : 0,
    fingerprint: _modalEditFingerprint(p),
  } };
  _renderCompleteModal();
  // The queue-advance logic runs as kjrModalCtrl's onClose hook, so ESC,
  // backdrop click AND the explicit close/cancel button (which all route
  // through kjrModalCtrl.close()) advance the bulk-complete queue identically
  // (FINDING B). Previously ESC/backdrop bypassed kjrCloseCompleteModal
  // entirely (it was only wired to the explicit button's onclick), silently
  // abandoning the rest of the batch. The hook is the single source of the
  // advance - kjrModalCtrl.close() clears it before invoking, so there is no
  // double-advance risk even though the button's onclick also calls close().
  kjrModalCtrl.open(document.getElementById('kjr-complete-back'), { onClose: _kjrAdvanceCompleteQueue });
}

// Single source of truth for what happens when the complete modal closes,
// by whatever path (button, ESC, backdrop). Registered as kjrModalCtrl's
// onClose hook in kjrOpenCompleteModal - do not call this directly from
// anywhere except that hook, or the queue could double-advance.
function _kjrAdvanceCompleteQueue(){
  _kjrCompleteCtx = null;
  // If a bulk-complete queue is in progress, continue with the next pending row.
  if (_kjrCompleteQueue.length) {
    const next = _kjrCompleteQueue.shift();
    setTimeout(() => kjrOpenCompleteModal(next), 50);
  }
}

// Explicit close/cancel entry point (button onclick in index.html, and the
// post-push-to-inventory success path). Just closes the dialog - the actual
// queue-advance happens once, via the onClose hook above, no matter how the
// dialog ends up closing.
function kjrCloseCompleteModal(){
  const back = document.getElementById('kjr-complete-back');
  if (back) kjrModalCtrl.close(back);
  else _kjrAdvanceCompleteQueue(); // dialog missing from DOM - hook never fires, advance manually
}

function kjrCompleteAddItem(){
  if (!_kjrCompleteCtx) return;
  // Default new item gets the remaining unallocated cost
  const allocated = _kjrCompleteCtx.items.reduce((s,i) => s + (parseFloat(i.cost)||0), 0);
  const remaining = Math.max(0, +(_kjrCompleteCtx.sgdCost - allocated).toFixed(2));
  _kjrCompleteCtx.items.push({ table:'singles', name:'', cost: remaining });
  _renderCompleteModal();
}
function kjrCompleteRemoveItem(idx){
  if (!_kjrCompleteCtx) return;
  _kjrCompleteCtx.items.splice(idx, 1);
  if (_kjrCompleteCtx.items.length === 0) {
    _kjrCompleteCtx.items.push({ table:'singles', name:'', cost: _kjrCompleteCtx.sgdCost });
  }
  _renderCompleteModal();
}
function kjrCompleteUpdateField(idx, field, value){
  if (!_kjrCompleteCtx) return;
  const it = _kjrCompleteCtx.items[idx];
  it[field] = field === 'cost' ? (parseFloat(value)||0) : value;
  _renderCompleteSummary();
  // Changing the Type shows/hides the Language + Condition fields, so the
  // whole item block has to be rebuilt - a preview refresh alone isn't enough.
  if (field === 'table') { _renderCompleteModal(); return; }
  if (field === 'name') {
    // Auto-sync the Language (and Condition for singles) dropdowns from words
    // typed in the name - e.g. typing "japanese" flips Language to JP. Only
    // when the user hasn't manually overridden that dropdown.
    if (typeof parseSmartLine === 'function') {
      const parsed = parseSmartLine(String(value||''));
      if (parsed) {
        if ((it.table === 'singles' || it.table === 'slabs') && parsed.languageExplicit && !it._langUserSet) {
          it.language = parsed.language;
          const sel = document.getElementById('kjr-complete-lang-' + idx);
          if (sel) sel.value = it.language;
        }
        if (it.table === 'singles' && parsed.conditionExplicit && !it._condUserSet) {
          it.condition = parsed.condition;
          const csel = document.getElementById('kjr-complete-cond-' + idx);
          if (csel) csel.value = it.condition;
        }
      }
    }
    _renderCompletePreview(idx);
  }
}

// Manual dropdown picks - flag as user-set so name-typing stops overriding.
// Picking "Auto" (empty) re-enables auto-sync from the name.
function kjrCompleteSetLang(idx, value){
  const it = _kjrCompleteCtx && _kjrCompleteCtx.items[idx];
  if (!it) return;
  it.language = value;
  it._langUserSet = (value !== '');
  _renderCompletePreview(idx);
}
function kjrCompleteSetCond(idx, value){
  const it = _kjrCompleteCtx && _kjrCompleteCtx.items[idx];
  if (!it) return;
  it.condition = value;
  it._condUserSet = (value !== '');
  _renderCompletePreview(idx);
}

// Render a one-line preview under each item's Name input showing exactly
// which fields parseSmartLine will populate on save. Mirrors the chip that
// appears in the Quick Entry bar so the user can verify before confirming.
function _renderCompletePreview(idx){
  if (!_kjrCompleteCtx) return;
  const el = document.getElementById('kjr-complete-preview-' + idx);
  if (!el) return;
  const it = _kjrCompleteCtx.items[idx];
  const raw = String(it.name || '').trim();
  if (!raw || typeof parseSmartLine !== 'function') { el.innerHTML = ''; return; }
  const parsed = parseSmartLine(raw);
  if (!parsed) { el.innerHTML = ''; return; }
  const chips = [];
  // Always show the cleaned name first so the user sees what will land in
  // the Card column.
  chips.push('<span style="color:var(--text)">' + kjrEscape(parsed.name || raw) + '</span>');
  if (it.table === 'slabs') {
    if (parsed.grader) chips.push(kjrEscape(parsed.grader) + (parsed.grade ? ' ' + kjrEscape(parsed.grade) : ''));
    const slabLang = it.language || parsed.language;
    if (slabLang)      chips.push(kjrEscape(slabLang));
    if (parsed.certNo) chips.push('#' + kjrEscape(parsed.certNo));
    if (parsed.rank)   chips.push(kjrEscape(parsed.rank));
  } else if (it.table === 'singles') {
    const sLang = it.language || parsed.language;
    const sCond = it.condition || parsed.condition;
    if (sLang)            chips.push(kjrEscape(sLang));
    if (sCond)            chips.push(kjrEscape(sCond));
    if (parsed.set)       chips.push(kjrEscape(parsed.set));
  }
  if (chips.length <= 1) { el.innerHTML = ''; return; }
  el.innerHTML = '<span style="color:var(--text3);font-size:12px;font-weight:500;margin-right:6px">Will save as</span>' +
    chips.join('<span style="color:var(--text3);margin:0 6px">·</span>');
}

function _renderCompleteSummary(){
  if (!_kjrCompleteCtx) return;
  const allocated = _kjrCompleteCtx.items.reduce((s,i) => s + (parseFloat(i.cost)||0), 0);
  const diff = +(allocated - _kjrCompleteCtx.sgdCost).toFixed(2);
  const el = document.getElementById('kjr-complete-summary');
  if (!el) return;
  let cls = 'pos', msg = '✓ Allocation matches transaction total';
  if (Math.abs(diff) > 0.5) {
    cls = diff > 0 ? 'neg' : 'amber';
    msg = (diff > 0 ? 'Over by S$' : 'Under by S$') + Math.abs(diff).toFixed(0) +
          ' - adjust amounts so they sum to S$' + Math.round(_kjrCompleteCtx.sgdCost);
  }
  el.className = 'kjr-complete-summary ' + cls;
  el.textContent = 'Total: S$' + Math.round(allocated) + ' of S$' + Math.round(_kjrCompleteCtx.sgdCost) + '  ·  ' + msg;
}

function _renderCompleteModal(){
  const p = DB.ebayPurchases.find(r => r.id === _kjrCompleteCtx.rowId);
  if (!p) return;
  const ctx = _kjrCompleteCtx;
  const TARGETS = [
    ['singles',      'Single'],
    ['slabs',        'Slab'],
    ['etbs',         'ETB'],
    ['boosterBoxes', 'Booster Box'],
    ['boosterPacks', 'Booster Pack'],
  ];
  const targetOpts = (sel) => TARGETS.map(([v,l]) => `<option value="${v}" ${v===sel?'selected':''}>${l}</option>`).join('');
  const LANGS = ['EN','JP','CN','KR','FR','DE','IT','ES','PT','TH'];
  const CONDS = ['Near Mint','Lightly Played','Moderately Played','Heavily Played','Damaged','Mint'];
  const langOpts = (sel) => `<option value="">Auto</option>` + LANGS.map(l => `<option value="${l}" ${l===sel?'selected':''}>${l}</option>`).join('');
  const condOpts = (sel) => `<option value="">Auto (Near Mint)</option>` + CONDS.map(c => `<option value="${c}" ${c===sel?'selected':''}>${c}</option>`).join('');

  const itemsHtml = ctx.items.map((it, idx) => `
    <div class="kjr-complete-item">
      <div class="kjr-complete-item-num">${idx+1}</div>
      <div class="kjr-complete-item-fields">
        <div class="form-grid" style="margin-bottom:0">
          <div class="form-group">
            <label class="lbl">Type</label>
            <select class="fi" onchange="kjrCompleteUpdateField(${idx}, 'table', this.value)">${targetOpts(it.table)}</select>
          </div>
          <div class="form-group">
            <label class="lbl">Cost (SGD)</label>
            <input class="fi" type="number" min="0" step="0.01" value="${it.cost}" oninput="kjrCompleteUpdateField(${idx}, 'cost', this.value)">
          </div>
          ${(it.table === 'singles' || it.table === 'slabs') ? `
          <div class="form-group">
            <label class="lbl">Language</label>
            <select class="fi" id="kjr-complete-lang-${idx}" onchange="kjrCompleteSetLang(${idx}, this.value)">${langOpts(it.language||'')}</select>
          </div>
          ` : ''}
          ${it.table === 'singles' ? `
          <div class="form-group">
            <label class="lbl">Condition</label>
            <select class="fi" id="kjr-complete-cond-${idx}" onchange="kjrCompleteSetCond(${idx}, this.value)">${condOpts(it.condition||'')}</select>
          </div>
          ` : ''}
          <div class="form-group full">
            <label class="lbl">Name / Product</label>
            <input class="fi" type="text" value="${kjrEscape(it.name)}" oninput="kjrCompleteUpdateField(${idx}, 'name', this.value)" placeholder="e.g. Charizard ex 223 · PSA 10 #12345 · Surging Sparks ETB">
            <div id="kjr-complete-preview-${idx}" style="margin-top:6px;font-size:11px;line-height:1.5"></div>
          </div>
        </div>
      </div>
      <button class="btn btn-ghost btn-sm" onclick="kjrCompleteRemoveItem(${idx})" title="Remove">×</button>
    </div>
  `).join('');
  document.getElementById('kjr-complete-body').innerHTML = `
    <div class="kjr-complete-header">
      <div style="font-size:12px;color:var(--text3);font-weight:500;margin-bottom:6px">Transaction</div>
      <div style="font-size:13px;color:var(--text);line-height:1.6">
        <strong>${kjrEscape(p.product || '(no product)')}</strong><br>
        <span style="color:var(--text3);font-size:11px">
          ${kjrEscape(p.tracking || 'no tracking')} · ${kjrEscape(toDateMmmYyyy(p.date)||'')} · Total <strong style="color:var(--text)">S$${Math.round(ctx.sgdCost)}</strong>
        </span>
      </div>
    </div>
    <div style="margin-top:16px;display:flex;align-items:center;justify-content:space-between">
      <div style="font-size:12px;color:var(--text3);font-weight:500">Items to push into inventory</div>
      <button class="btn btn-sm" onclick="kjrCompleteAddItem()">+ Add another item</button>
    </div>
    <div class="kjr-complete-items">${itemsHtml}</div>
    <div id="kjr-complete-summary" class="kjr-complete-summary"></div>
  `;
  _renderCompleteSummary();
  // Seed the parsed-preview chip for every item now that the DOM exists.
  ctx.items.forEach((_, i) => _renderCompletePreview(i));
}

async function kjrConfirmCompletion(){
  const ctx = _kjrCompleteCtx;
  if (!ctx || ctx.confirming) return;
  ctx.confirming = true;
  try {
    let p = _kjrReviewedCompletionRow(ctx);
    if (!p) return;
    // Validate: every item needs a name, total should be in the same ballpark
    for (const it of ctx.items) {
      if (!String(it.name||'').trim()) { toast && toast('Every item needs a name'); return; }
    }
    const allocationReview = JSON.stringify([ctx.sgdCost, ctx.items]);
    const allocated = ctx.items.reduce((s,i) => s + (parseFloat(i.cost)||0), 0);
    if (Math.abs(allocated - ctx.sgdCost) > 0.5) {
      if (!await kjrConfirm('Allocated S$' + Math.round(allocated) + ' but transaction total is S$' + Math.round(ctx.sgdCost) + '. Continue anyway?', {ok:'Continue'})) return;
    }
    if (ctx !== _kjrCompleteCtx) return;
    if (JSON.stringify([ctx.sgdCost, ctx.items]) !== allocationReview) {
      toast('Your allocation changed while confirmation was open. Review it and confirm again.');
      return;
    }
    p = _kjrReviewedCompletionRow(ctx);
    if (!p) return;
    const today = kjrLocalDay();
    const norm = (table, raw) => (typeof normalizeRecord === 'function') ? normalizeRecord(table, raw) : raw;
    const newIds = [];
    const stagedInventory = [];
    ctx.items.forEach(it => {
      const cost = parseFloat(it.cost)||0;
      const rawName = String(it.name).trim();
      const note = '';
      // Reuse the Quick Entry parser so a raw eBay product line like
      // "Serperior ex 164 tag 10 Z4006099" is split into clean name + grader +
      // grade + cert# (slab) or name + language + condition + set (single).
      // Without this, the entire raw line lands in the Card column. Only the
      // singles/slabs paths benefit - ETB / booster boxes / packs use the
      // product string verbatim.
      const parsed = (typeof parseSmartLine === 'function') ? parseSmartLine(rawName) : null;
      const cleanName = (parsed && parsed.name && parsed.name !== '(unnamed)') ? parsed.name : rawName;
      if (it.table === 'singles') {
        // Explicit fields typed in the modal win; parseSmartLine fills the rest.
        const lang = it.language || (parsed && parsed.language) || 'EN';
        const cond = it.condition || (parsed && parsed.condition) || 'Near Mint';
        const typ  = (parsed && parsed.type === 'slab') ? 'raw' : ((parsed && parsed.type) || 'raw');
        const item = norm('singles', {
          id: kjrId('s'),
          name: cleanName,
          language: lang,
          type: typ,
          condition: cond,
          set: (parsed && parsed.set) || '',
          status: 'Available',
          costPrice: cost,
          datePurchased: today,
          notes: note,
          priceHistory: []
        });
        stagedInventory.push({ table: 'singles', item }); newIds.push({table:'singles', id:item.id});
      } else if (it.table === 'slabs') {
        // Explicit language typed in the modal wins; parseSmartLine fills the rest.
        const lang = it.language || (parsed && parsed.language) || 'EN';
        const item = norm('slabs', {
          id: kjrId('sl'),
          name: cleanName,
          type: 'slab',
          language: lang,
          grader: (parsed && parsed.grader) || '',
          grade:  (parsed && parsed.grade)  || '',
          certNo: (parsed && parsed.certNo) || '',
          rank:   (parsed && parsed.rank)   || '',
          status: 'Available',
          costPrice: cost,
          dateListed: today,
          notes: note,
          priceHistory: []
        });
        stagedInventory.push({ table: 'slabs', item }); newIds.push({table:'slabs', id:item.id});
      } else if (it.table === 'etbs') {
        const item = norm('etbs', { id: kjrId('etb'), product: cleanName, status:'In Stock', totalPrice: cost, condition:'Mint', date: today });
        stagedInventory.push({ table: 'etbs', item }); newIds.push({table:'etbs', id:item.id});
      } else if (it.table === 'boosterBoxes') {
        const item = norm('boosterBoxes', { id: kjrId('bb'), product: cleanName, status:'Unopened Stock', qty:1, unitPrice: cost, totalPrice: cost, date: today, notes: note });
        stagedInventory.push({ table: 'boosterBoxes', item }); newIds.push({table:'boosterBoxes', id:item.id});
      } else if (it.table === 'boosterPacks') {
        const item = norm('boosterPacks', { id: kjrId('bp'), product: cleanName, status:'Sealed', qty:1, unitPrice: cost, totalPrice: cost, date: today, notes: note });
        stagedInventory.push({ table: 'boosterPacks', item }); newIds.push({table:'boosterPacks', id:item.id});
      }
    });
    stagedInventory.forEach(({ table, item }) => kjrStampCreatedMetadata(item, table));
    const nextPurchase = {
      ...JSON.parse(JSON.stringify(p)),
      status: 'Completed',
      completedAt: today,
      lastUpdated: Date.now(),
      _linkedInventory: newIds
    };
    const operations = [
      ...stagedInventory.map(entry => _upsertOperation(_tblName(entry.table), entry.item)),
      _upsertOperation('ebay_purchases', nextPurchase)
    ];
    if (!isLocalhostPreview() && !_queueMutationGroup(operations)) {
      toastError('Completion stopped because its sync transaction could not be saved safely');
      return;
    }
    snapshotForUndo();
    stagedInventory.forEach(({ table, item }) => {
      DB[table] = DB[table] || [];
      DB[table].push(item);
      markDirty(table, item.id);
    });
    Object.assign(p, nextPurchase);
    markDirty('ebayPurchases', p.id);
    saveData();
    // Notify the recent-add pinning helper so new rows surface at the top of
    // their tables. Cosmetic: the row itself is already saved above, this only
    // affects sort position on the next render.
    newIds.forEach(({table, id}) => { try { _pinRecentlyAdded(table, id); } catch(e) { console.warn('[pin] _pinRecentlyAdded failed for ' + table + '/' + id + ':', e); } });
    // The new singles and slabs get their card art looked up in the background (v4.4): the rows are in DB and saved by now. Cosmetic, it
    // can never fail the completion.
    try {
      ['singles', 'slabs'].forEach(t => {
        const ids = newIds.filter(n => n.table === t).map(n => n.id);
        if (ids.length && typeof kjrArtBackfillRows === 'function') kjrArtBackfillRows(t, ids);
      });
    } catch(e) { /* art is cosmetic, never into the completion */ }
    // Refresh every affected tab
    renderEbayPurchases();
    if (typeof renderSingles === 'function')        renderSingles();
    if (typeof renderSlabs === 'function')          renderSlabs();
    if (typeof renderEtbs === 'function')           renderEtbs();
    if (typeof renderBoosterBoxes === 'function')   renderBoosterBoxes();
    if (typeof renderBoosterPacks === 'function')   renderBoosterPacks();
    if (typeof renderDashboard === 'function')      renderDashboard();
    clLog && clLog('complete', 'ebayPurchases', p.product||p.tracking||p.id, '→ ' + newIds.length + ' item(s) into inventory');
    toast && toast('Pushed ' + newIds.length + ' item(s) into inventory');
    kjrCloseCompleteModal();
  } finally {
    ctx.confirming = false;
  }
}

// Legacy entry point kept for any cached HTML out there (the inline "Mark
// Received" buttons in the rendered rows). Aliased to the new pipeline.
function kjrMarkReceived(id){ return kjrEbayAdvance(id); }
function kjrMarkCompleted(id){ return kjrOpenCompleteModal(id); }

// ═════════════ Hook into showPage so renders fire ═════════════
(function(){
  if (window._kjrShowPageWrappedV2) return;
  window._kjrShowPageWrappedV2 = true;
  const orig = window.showPage;
  window.showPage = function(name){
    orig.apply(this, arguments);
    if (name === 'etbs') renderEtbs();
    else if (name === 'boosterBoxes') renderBoosterBoxes();
    else if (name === 'ebay') renderEbayPurchases();
  };
  document.addEventListener('DOMContentLoaded', () => setTimeout(() => {
    // Cosmetic: best-effort re-render after cloud load settles. A failure
    // here just leaves these tabs showing whatever they last rendered.
    try { renderEtbs(); renderBoosterBoxes(); renderEbayPurchases(); } catch(e) { console.warn('[render] delayed etbs/boosterBoxes/ebay render failed:', e); }
  }, 1500));
})();
// ═════════════ Booster Packs ═════════════
const KJR_BP_FIELDS = [
  { key:'date',       label:'Date',         type:'date' },
  { key:'product',    label:'Product',      type:'text' },
  { key:'unitPrice',  label:'Unit Price',   type:'number' },
  { key:'qty',        label:'Quantity',     type:'number' },
  { key:'totalPrice', label:'Total Price',  type:'number' },
  { key:'status',     label:'Status',       type:'select', options:['Sealed','Opened','Sold','Reserved'] },
  { key:'notes',      label:'Notes',        type:'textarea' },
];
function kjrOpenBpModal(idOrItem){
  const isNew = !idOrItem;
  // Edit buttons pass the row id (not the row JSON, which broke on fields
  // containing '&#39;' when inlined into an onclick attribute) - resolve to
  // the live DB record here. A plain object is still accepted defensively.
  let item;
  if (isNew) item = { id: kjrId('bp'), status:'Sealed', date:kjrLocalDay(), qty:1 };
  else if (typeof idOrItem === 'string') item = (DB.boosterPacks || []).find(r => r.id === idOrItem) || { id: idOrItem };
  else item = idOrItem;
  kjrOpenModal({ dbKey:'boosterPacks', singular:'Booster Pack', fields:KJR_BP_FIELDS, item, isNew, after:renderBoosterPacks });
}
function renderBoosterPacks(){
  kjrNavCountsRefresh(); // the sidebar counts (v3.73), a pure read of DB
  const rows = DB.boosterPacks || [];
  const q = _v('kjr-bp-search'), statF = _v('kjr-bp-status');
  const cfDate = _v('kjr-bp-cf-date'), cfProd = _v('kjr-bp-cf-product'), cfNotes = _v('kjr-bp-cf-notes');
  const cfUnit = _v('kjr-bp-cf-unit'), cfQty = _v('kjr-bp-cf-qty'), cfTotal = _v('kjr-bp-cf-total');
  const cfMkt = _v('kjr-bp-cf-mkt'), cfList = _v('kjr-bp-cf-list');
  const filtered = rows.filter(r =>
    kjrMatchUniversal(q, r, 'boosterPacks') &&
    (!statF || r.status === statF) &&
    kjrMatchDateFilter(cfDate, r.date) && kjrMatchFilter(cfProd, r.product) && kjrMatchFilter(cfNotes, r.notes) &&
    kjrMatchNumFilter(cfUnit, r.unitPrice) && kjrMatchNumFilter(cfQty, r.qty) && kjrMatchNumFilter(cfTotal, r.totalPrice) &&
    kjrMatchNumFilter(cfMkt, r.marketPrice) && kjrMatchNumFilter(cfList, r.carousellPrice)
  );
  const sorted = kjrApplySort(filtered, 'boosterPacks');
  const active   = _pinRecentsToTop(sorted.filter(r => kjrIsActiveStatus('boosterPacks', r.status)), 'boosterPacks');
  const inactive = sorted.filter(r => !kjrIsActiveStatus('boosterPacks', r.status));
  const sealed = active.filter(r => /sealed/.test((r.status||'').toLowerCase()));
  const totalPacks = sealed.reduce((s,r) => s + (kjrNum(r.qty)||1), 0);
  const sealedVal  = sealed.reduce((s,r) => s + kjrSealedMarketInfo('boosterPacks', r).value, 0);
  document.getElementById('kjr-bp-stats').innerHTML =
    kjrStatCard('Sealed Lots', sealed.length, 'Status = Sealed') +
    kjrStatCard('Sealed Packs', totalPacks.toString(), 'Sum of qty for Sealed rows') +
    kjrStatCard('Sealed Value', kjrFmt(sealedVal) || 'S$0', 'Market price each times qty for Sealed rows, cost where no price is set');
  const rowHtml = (r, sold) => '<tr' + (sold ? ' class="sold-row"' : '') + '>' +
    '<td data-col-key="date">'+kjrEscape(toDateMmmYyyy(r.date)||'')+'</td>' +
    '<td data-col-key="product" style="text-align:left">'+kjrEscape(r.product||'')+'</td>' +
    '<td data-col-key="unitPrice" class="num">'+kjrFmt(r.unitPrice)+'</td>' +
    '<td data-col-key="qty" class="num">'+kjrEscape(r.qty||'')+'</td>' +
    '<td data-col-key="totalPrice" class="num">'+kjrFmt(r.totalPrice)+'</td>' +
    // Inline market + carousell price - same UX as Singles/Slabs/Booster Boxes.
    '<td data-col-key="marketPrice" class="num"' + (kjrSealedMarketTitle('boosterPacks', r) ? ' title="' + kjrEscape(kjrSealedMarketTitle('boosterPacks', r)) + '"' : '') + '><input class="kjr-inline" style="width:80px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:right" value="'+kjrEscape(kjrNum(r.marketPrice) > 0 ? '$'+Math.round(kjrNum(r.marketPrice)) : '')+'" placeholder="-" aria-label="Market price for one pack in S$" data-sealed-price="boosterPacks/' + kjrEscape(r.id) + '" onchange="updateField(\'boosterPacks\',' + kjrInlineArg(r.id) + ',\'marketPrice\',kjrMoneyStr(this.value))"></td>' +
    '<td data-col-key="carousellPrice" class="num"><input class="kjr-inline" style="width:80px;background:transparent;border:none;color:var(--text);font-family:inherit;font-size:12px;text-align:right" value="'+kjrEscape(kjrNum(r.carousellPrice) > 0 ? '$'+Math.round(kjrNum(r.carousellPrice)) : '')+'" placeholder="-" onchange="updateField(\'boosterPacks\',' + kjrInlineArg(r.id) + ',\'carousellPrice\',kjrMoneyStr(this.value))"></td>' +
    '<td data-col-key="status">'+kjrPill(r.status)+'</td>' +
    '<td data-col-key="notes" style="text-align:left;color:var(--text2);font-size:12px">'+kjrEscape(r.notes||'')+'</td>' +
    '<td data-col-key="actions"><span class="kjr-row-actions">' +
      '<button class="btn btn-ghost btn-sm" onclick="kjrOpenBpModal(' + kjrInlineArg(r.id) + ')">Edit</button>' +
      '<button class="btn btn-ghost btn-sm kjr-del-x" onclick="kjrDeleteRow(\'boosterPacks\',' + kjrInlineArg(r.id) + ')" title="Delete" aria-label="Delete">×</button>' +
    '</span></td>' +
    '</tr>';
  let body = active.map(r => rowHtml(r, false)).join('');
  if (active.length === 0 && inactive.length === 0) {
    body = kjrInvEmptyRow(rows.length > 0
      ? { colspan: 10, filtered: true }
      : { colspan: 10, filtered: false, icon: '📦', title: 'No Booster Packs yet',
          sub: 'Track sealed Booster Packs here, cost, market and Carousell price side by side.',
          ctaLabel: '+ Add Pack', ctaAction: 'kjrOpenBpModal()' });
  } else if (active.length === 0) {
    body = kjrInvEmptyRow({ colspan: 10, filtered: false, icon: '📦', title: 'No Sealed Booster Packs',
      sub: 'All tracked Booster Packs are marked Sold or Traded. Expand Sold / Traded below to see them.',
      ctaLabel: '+ Add Pack', ctaAction: 'kjrOpenBpModal()' });
  }
  body += kjrSoldToggleRow('boosterPacks', inactive.length, 10);
  if (_kjrSoldOpen.boosterPacks) body += inactive.map(r => rowHtml(r, true)).join('');
  document.getElementById('kjr-bp-body').innerHTML = body;
  if (typeof _kjrColApply === 'function')  _kjrColApply('boosterPacks');
  if (typeof _kjrColAttach === 'function') _kjrColAttach('boosterPacks');
  if (typeof updateFiltersBadge === 'function') updateFiltersBadge('boosterPacks');
}

// ═════════════ Hook into showPage ═════════════
(function(){
  const orig = window.showPage;
  window.showPage = function(name){
    orig.apply(this, arguments);
    if (name === 'boosterPacks') renderBoosterPacks();
  };
})();

// kjrConfirm answers a second question "no" without showing it. A one-time prompt asked then would be saved as declined unseen,
// so it waits for a later load.
function _kjrQuestionOnScreen(){
  const dlg = document.getElementById('kjr-confirm-dialog');
  return !!(dlg && dlg.open);
}

// ═════════════ Auto-migrate BP rows out of Booster Boxes (one-time) ═════
async function kjrMigrateBoxesToPacks(){
  if (localStorage.getItem('kjr_packs_migrated_v1')) return; // '1' done, 'skipped' declined
  const boxes = DB.boosterBoxes || [];
  // BP marker = word-boundary BP, or name contains "pack" but not "package/packed/packing/backpack"
  const isPack = (name) => {
    const s = String(name||'');
    if (/\bBP\b/.test(s)) return true;
    if (/pack/i.test(s) && !/package|packed|packing|backpack/i.test(s)) return true;
    return false;
  };
  const toMove = boxes.filter(b => isPack(b.product || b.name));
  if (!toMove.length) { localStorage.setItem('kjr_packs_migrated_v1', '1'); return; }

  if (_kjrQuestionOnScreen()) return;
  if (!await kjrConfirm('Found ' + toMove.length + ' row' + (toMove.length===1?'':'s') + ' in Booster Boxes that look like Packs (name contains "BP" or "pack"). Move them to the new Booster Packs tab?', {ok:'Move to Packs'})) {
    localStorage.setItem('kjr_packs_migrated_v1', 'skipped');
    return;
  }

  const deleteTargets = (typeof _preflightSourceDeletes === 'function')
    ? await _preflightSourceDeletes([{ table: 'boosterBoxes', rows: toMove }])
    : null;
  if (deleteTargets === null) {
    toastError('Migration stopped because old cloud rows could not be queued for safe deletion');
    return;
  }

  // Move locally
  DB.boosterPacks = DB.boosterPacks || [];
  toMove.forEach(b => {
    DB.boosterPacks.push({ ...b, status: b.status === 'Unopened Stock' ? 'Sealed' : b.status });
    markDirty('boosterPacks', b.id);
  });
  // Remove from boxes locally
  DB.boosterBoxes = boxes.filter(b => !isPack(b.product || b.name));
  // Persist the move before awaiting cloud deletes. The new pack's v2 dirty
  // marker already holds its exact bytes, and the cache must also contain the
  // moved row if this tab closes during a slow DELETE.
  saveData();

  // Sync: delete from booster_boxes in cloud, upsert into booster_packs
  let dErr = 0;
  const deleteResults = await _runPreflightedDeletes(deleteTargets);
  dErr = deleteResults.filter(result => result === false).length;
  if (typeof toast === 'function') {
    toast('Migrated ' + toMove.length + ' pack rows.' + (dErr ? ' (' + dErr + ' delete errors - see console)' : ''));
  }
  localStorage.setItem('kjr_packs_migrated_v1', '1');
  renderBoosterPacks();
  renderBoosterBoxes();
}

// ═════════════ One-time: re-parse slab names that still carry grader/grade ═════════════
// Backfill for legacy slab rows that were pushed into inventory from the eBay
// pipeline BEFORE kjrConfirmCompletion learned to call parseSmartLine. Those
// rows look like: name="Serperior ex 164 tag 10 Z4006099" with grader / grade /
// certNo all blank. We detect them by re-running the slab regex against the
// stored name; if it still matches, parseSmartLine gives us the split.
//
// Safety guards (so we never clobber correctly-entered rows):
//   • Only touches slabs whose CURRENT name still matches the grader+grade rx.
//   • Only fills grader/grade/certNo/rank if those fields are currently empty
//     - never overrides values the user already typed.
//   • Skips rows where the parser would produce an unnamed leftover.
//   • Confirms with the user before mutating, with a preview of the changes.
async function kjrReparseSlabNames(){
  if (localStorage.getItem('kjr_slab_reparse_v1')) return; // '1' done, 'skipped' declined
  if (typeof parseSmartLine !== 'function') return;
  const slabs = DB.slabs || [];
  const slabRx = /\b(TAG|PSA|CGC|ACE|BGS)\s+(10|9\.5|9|8\.5|8|7|6|5)\b/i;
  const toFix = [];
  slabs.forEach(row => {
    const name = String(row.name || '');
    if (!slabRx.test(name)) return;            // grader+grade not in name
    const parsed = parseSmartLine(name);
    if (!parsed || !parsed.grader) return;     // couldn't extract grader
    if (!parsed.name || parsed.name === '(unnamed)') return;
    if (parsed.name === name) return;          // nothing to strip
    toFix.push({ row, parsed });
  });
  if (!toFix.length) { localStorage.setItem('kjr_slab_reparse_v1', '1'); return; }

  const preview = toFix.slice(0, 6).map(({row, parsed}) => {
    const tail = (parsed.grader || '') + (parsed.grade ? ' ' + parsed.grade : '') +
                 (parsed.certNo ? ' #' + parsed.certNo : '') +
                 (parsed.rank ? ' · ' + parsed.rank : '');
    return '• "' + esc(row.name) + '"\n     → "' + esc(parsed.name) + '"  +  ' + esc(tail);
  }).join('\n');
  const more = toFix.length > 6 ? '\n…and ' + (toFix.length - 6) + ' more' : '';
  if (_kjrQuestionOnScreen()) return;
  if (!await kjrConfirm(
    'Found ' + toFix.length + ' slab row' + (toFix.length === 1 ? '' : 's') +
    ' with grader / grade / cert# still inside the name field.\n\n' +
    'Auto-split them into the proper columns?\n\n' + preview + more,
    {ok:'Auto-split'}
  )) {
    localStorage.setItem('kjr_slab_reparse_v1', 'skipped');
    return;
  }

  toFix.forEach(({row, parsed}) => {
    row.name = parsed.name;
    // Only fill blanks - never overwrite values the user may have set by hand.
    if (!row.grader) row.grader = parsed.grader || '';
    if (!row.grade)  row.grade  = parsed.grade  || '';
    if (!row.certNo) row.certNo = parsed.certNo || '';
    if (!row.rank)   row.rank   = parsed.rank   || '';
    markDirty('slabs', row.id);
  });
  saveData();
  if (typeof toast === 'function') toast('Re-parsed ' + toFix.length + ' slab row' + (toFix.length === 1 ? '' : 's') + '.');
  if (typeof clLog === 'function') clLog('migrate', 'slabs', 'reparsed ' + toFix.length + ' name(s)');
  localStorage.setItem('kjr_slab_reparse_v1', '1');
  if (typeof renderSlabs === 'function') renderSlabs();
}

function kjrRunPostLoadMigrations() {
  setTimeout(() => { kjrMigrateBoxesToPacks().catch(e => console.error('migrate err', e)); }, 2500);
  setTimeout(() => { kjrReparseSlabNames().catch(e => console.error('slab reparse err', e)); }, 3500);
}

document.addEventListener('DOMContentLoaded', () => {
  const gate = document.getElementById('kjr-auth-gate');
  // The dependency-free harness has no real gate. Production migrations are
  // started by initDB only after the owner session and cloud load succeed.
  if (!gate || gate.tagName !== 'SECTION') kjrRunPostLoadMigrations();
  // Cosmetic: best-effort re-render, tab just shows stale content on failure.
  setTimeout(() => { try { renderBoosterPacks(); } catch(e) { console.warn('[render] delayed renderBoosterPacks failed:', e); } }, 1500);
});
// ═════════════ Combined Boxes + Packs stats ═════════════
(function(){
  if (window._kjrBbBpStatsInstalled) return;
  window._kjrBbBpStatsInstalled = true;

  function renderBbBpStats(){
    const boxes = DB.boosterBoxes || [];
    const packs = DB.boosterPacks || [];
    const sealedBoxes = boxes.filter(r => (r.status||'').toLowerCase().includes('unopened'));
    const sealedPacks = packs.filter(r => (r.status||'').toLowerCase().includes('sealed'));
    const boxUnits  = sealedBoxes.reduce((s,r) => s + kjrNum(r.qty), 0);
    const packUnits = sealedPacks.reduce((s,r) => s + kjrNum(r.qty), 0);
    const boxVal    = sealedBoxes.reduce((s,r) => s + kjrSealedMarketInfo('boosterBoxes', r).value, 0);
    const packVal   = sealedPacks.reduce((s,r) => s + kjrSealedMarketInfo('boosterPacks', r).value, 0);
    const el = document.getElementById('kjr-bbbp-stats');
    if (!el) return;
    el.innerHTML =
      kjrStatCard('Total Sealed', kjrFmt(boxVal+packVal) || 'S$0', 'Value of sealed boxes and packs: market price each times qty, cost where no price is set') +
      kjrStatCard('Sealed Boxes', boxUnits.toString(),  'Sum of qty across Unopened box rows') +
      kjrStatCard('Sealed Packs', packUnits.toString(), 'Sum of qty across Sealed pack rows');
    // little count badges next to each section header
    const bbBadge = document.getElementById('kjr-bb-count-badge');
    const bpBadge = document.getElementById('kjr-bp-count-badge');
    if (bbBadge) bbBadge.textContent = boxes.length + ' row' + (boxes.length===1?'':'s');
    if (bpBadge) bpBadge.textContent = packs.length + ' row' + (packs.length===1?'':'s');
  }
  window.renderBbBpStats = renderBbBpStats;

  // Wrap each render so the combined banner stays in sync.
  const origBB = window.renderBoosterBoxes;
  if (origBB) window.renderBoosterBoxes = function(){ const r = origBB.apply(this, arguments); renderBbBpStats(); return r; };
  const origBP = window.renderBoosterPacks;
  if (origBP) window.renderBoosterPacks = function(){ const r = origBP.apply(this, arguments); renderBbBpStats(); return r; };

  // Route old boosterPacks showPage calls to the unified boosterBoxes tab.
  const origShow = window.showPage;
  if (origShow) {
    window.showPage = function(name){
      const target = (name === 'boosterPacks') ? 'boosterBoxes' : name;
      return origShow.call(this, target);
    };
  }

  // Wipe the per-section stats containers that may still exist (the old
  // renderers set innerHTML on these; both now point at the same combined banner).
  document.addEventListener('DOMContentLoaded', () => {
    // Replace old IDs so any leftover writes go to a benign hidden element.
    ['kjr-bb-stats','kjr-bp-stats'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    // Cosmetic: best-effort re-render, tabs just show stale content on failure.
    setTimeout(() => { try { renderBoosterBoxes && renderBoosterBoxes(); renderBoosterPacks && renderBoosterPacks(); } catch(e) { console.warn('[render] delayed boosterBoxes/Packs render failed:', e); } }, 1500);
  });
})();
// ── USER GUIDE renderer ──────────────────────────────────────────────────────
(function() {
  let _rendered = false;
  let _slugify = function(s) {
    return String(s).toLowerCase()
      .replace(/[^a-z0-9\s\-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .substring(0, 80);
  };

  window.kjrGuideRender = function() {
    if (_rendered) return;
    if (typeof marked === 'undefined') {
      document.getElementById('guide-content').innerHTML = '<div class="guide-empty">Markdown library failed to load. Refresh the page.</div>';
      return;
    }
    const src = document.getElementById('guide-source');
    if (!src) return;
    const md = src.textContent.trim();
    // Configure marked: GFM, no embedded HTML risk because content is trusted (we wrote it)
    marked.setOptions({ gfm: true, breaks: false, headerIds: false, mangle: false });
    const html = marked.parse(md);
    const content = document.getElementById('guide-content');
    content.innerHTML = html;

    // Add IDs to h2/h3 headings for TOC links
    const tocItems = [];
    content.querySelectorAll('h2, h3').forEach(h => {
      const id = _slugify(h.textContent);
      h.id = id;
      tocItems.push({ level: h.tagName.toLowerCase(), text: h.textContent, id: id });
    });

    // Build TOC
    const tocHtml = tocItems.map(it =>
      '<a href="#' + it.id + '" class="toc-' + it.level + '" onclick="kjrGuideJump(\'' + it.id + '\');return false">' + it.text + '</a>'
    ).join('');
    document.getElementById('guide-toc-list').innerHTML = tocHtml;

    _rendered = true;
  };

  window.kjrGuideJump = function(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Mark active
    document.querySelectorAll('.guide-toc a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + id));
    // On mobile, close the toc after jump
    if (window.matchMedia('(max-width:900px)').matches) {
      document.querySelector('.guide-toc')?.classList.remove('mobile-open');
    }
  };

  window._kjrSetGuideSearchStatus = function(noResults) {
    const status = document.getElementById('guide-search-status');
    if (!status) return;
    status.hidden = !noResults;
    status.textContent = noResults ? 'No guide results. Clear the search to view the full guide.' : '';
  };

  window.kjrGuideSearch = function(query) {
    const q = (query || '').trim().toLowerCase();
    const content = document.getElementById('guide-content');
    if (!content) {
      window._kjrSetGuideSearchStatus(false);
      return;
    }
    // Remove any existing highlights
    content.querySelectorAll('mark.guide-hl').forEach(m => {
      const p = m.parentNode; p.replaceChild(document.createTextNode(m.textContent), m); p.normalize();
    });
    if (!q) {
      window._kjrSetGuideSearchStatus(false);
      return;
    }
    // Walk text nodes, wrap matches
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.nodeValue.trim() && n.parentNode.tagName !== 'SCRIPT' && n.parentNode.tagName !== 'STYLE') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    });
    const nodes = [];
    let n; while (n = walker.nextNode()) nodes.push(n);
    let firstMatch = null;
    nodes.forEach(node => {
      const text = node.nodeValue;
      const idx = text.toLowerCase().indexOf(q);
      if (idx < 0) return;
      const before = text.substring(0, idx);
      const match  = text.substring(idx, idx + q.length);
      const after  = text.substring(idx + q.length);
      const frag = document.createDocumentFragment();
      if (before) frag.appendChild(document.createTextNode(before));
      const m = document.createElement('mark');
      m.className = 'guide-hl';
      m.style.cssText = 'background:#f59e0b;color:#000;padding:0 2px;border-radius:2px';
      m.textContent = match;
      frag.appendChild(m);
      if (!firstMatch) firstMatch = m;
      if (after) frag.appendChild(document.createTextNode(after));
      node.parentNode.replaceChild(frag, node);
    });
    if (firstMatch) firstMatch.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window._kjrSetGuideSearchStatus(!firstMatch);
  };

  // Hook showPage so the guide renders the first time you open it
  const _origShow = window.showPage;
  window.showPage = function(id) {
    if (_origShow) _origShow(id);
    if (id === 'guide' && !_rendered) {
      // Defer to next frame so the page is visible before we render (gives "Loading..." a chance)
      requestAnimationFrame(kjrGuideRender);
    }
  };
})();
// ── SENTRY ERRORS PANEL ──────────────────────────────────────────────────────
(function() {
  var SENTRY_PROJECT_ID = '4511426243723264';
  var SENTRY_BASE = 'https://sentry.io/api/0';

  function relTime(iso) {
    var diff = Date.now() - new Date(iso).getTime();
    var s = Math.floor(diff / 1000);
    if (s < 60)    return 'just now';
    if (s < 3600)  return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    if (s < 604800) return Math.floor(s / 86400) + 'd ago';
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  var _orgSlug = null; // cached after first fetch

  window.openSentryPanel = function() {
    document.getElementById('sentry-drawer').classList.add('open');
    document.getElementById('sentry-drawer-overlay').classList.add('open');
    kjrModalCtrl.syncScroll();
    kjrSentryLoad();
  };

  window.closeSentryPanel = function() {
    document.getElementById('sentry-drawer').classList.remove('open');
    document.getElementById('sentry-drawer-overlay').classList.remove('open');
    kjrModalCtrl.syncScroll();
  };

  window.kjrSentryLoad = async function() {
    var body = document.getElementById('sentry-issues-body');
    var token = localStorage.getItem('_sentryToken');

    if (!token) {
      body.innerHTML =
        '<div class="sentry-auth">' +
          '<p style="margin-bottom:6px">Connect your Sentry account to view errors here.</p>' +
          '<p style="font-size:11px;color:var(--text3);margin-bottom:12px;line-height:1.6">Generate an auth token at <a href="https://sentry.io/settings/account/api/auth-tokens/" target="_blank" style="color:var(--accent)">sentry.io → Auth Tokens</a> with <strong style="color:var(--text)">project:read</strong> and <strong style="color:var(--text)">org:read</strong> scopes.</p>' +
          '<div style="display:flex;gap:8px">' +
            '<input id="sentry-token-input" type="password" class="fi" placeholder="sntrys_..." style="flex:1;font-size:12px;font-family:var(--font-mono)">' +
            '<button class="btn btn-primary btn-sm" onclick="kjrSentrySaveToken()">Connect</button>' +
          '</div>' +
        '</div>';
      return;
    }

    body.innerHTML = '<div class="sentry-empty" style="color:var(--text3)">Loading…</div>';

    try {
      // Discover org slug if not cached
      if (!_orgSlug) {
        var orgsRes = await fetch(SENTRY_BASE + '/organizations/?member=1', {
          headers: { 'Authorization': 'Bearer ' + token }
        });
        if (orgsRes.status === 401) {
          localStorage.removeItem('_sentryToken');
          body.innerHTML = '<div class="sentry-empty" style="color:var(--red)">Token invalid or expired. <button onclick="kjrSentryLoad()" class="btn btn-sm" style="margin-top:8px">Re-enter token</button></div>';
          return;
        }
        var orgs = await orgsRes.json();
        if (!orgs.length) { body.innerHTML = '<div class="sentry-empty">No organisations found.</div>'; return; }
        _orgSlug = orgs[0].slug;
        var footerOrg = document.getElementById('sentry-footer-org');
        if (footerOrg) footerOrg.textContent = orgs[0].name;
      }

      var issuesRes = await fetch(
        SENTRY_BASE + '/organizations/' + _orgSlug + '/issues/?project=' + SENTRY_PROJECT_ID +
        '&query=is:unresolved&limit=25&sort=date',
        { headers: { 'Authorization': 'Bearer ' + token } }
      );
      var issues = await issuesRes.json();

      if (!Array.isArray(issues) || !issues.length) {
        body.innerHTML = '<div class="sentry-empty">✓ No unresolved issues</div>';
        var badge = document.getElementById('sentry-badge');
        if (badge) badge.style.display = 'none';
        return;
      }

      // Update header badge
      var badge = document.getElementById('sentry-badge');
      if (badge) {
        badge.textContent = issues.length > 99 ? '99+' : issues.length;
        badge.style.display = 'flex';
      }

      // The level colours are tokens (--lvl-*, styles.css) so the light theme can swap the two that were hardcoded hex and unreadable on its rows.
      var levelColor = { error: 'var(--lvl-error)', fatal: 'var(--lvl-fatal)', warning: 'var(--lvl-warning)', info: 'var(--lvl-info)', debug: 'var(--lvl-debug)' };
      body.innerHTML = issues.map(function(issue) {
        var col = levelColor[issue.level] || 'var(--text3)';
        var link = typeof issue.permalink === 'string' && /^https:\/\/sentry\.io\//.test(issue.permalink) ? issue.permalink : 'https://sentry.io/';
        return '<a class="sentry-issue" href="' + kjrEscape(link) + '" target="_blank" rel="noopener noreferrer" title="Open in Sentry">' +
          '<div style="display:flex;align-items:flex-start;gap:8px">' +
            '<span style="color:' + col + ';font-size:10px;font-weight:700;text-transform:uppercase;flex-shrink:0;margin-top:3px;min-width:36px">' + kjrEscape(issue.level) + '</span>' +
            '<div style="flex:1;min-width:0">' +
              '<div style="font-size:12px;font-weight:500;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + kjrEscape(issue.title) + '</div>' +
              (issue.culprit ? '<div style="font-size:11px;color:var(--text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px">' + kjrEscape(issue.culprit) + '</div>' : '') +
            '</div>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;margin-top:8px;font-size:11px;color:var(--text3)">' +
            '<span>×' + Number(issue.count).toLocaleString() + ' events</span>' +
            '<span>' + relTime(issue.lastSeen) + '</span>' +
          '</div>' +
        '</a>';
      }).join('');

    } catch(e) {
      body.innerHTML = '<div class="sentry-empty" style="color:var(--red)">Failed to load: ' + kjrEscape(e.message) + '</div>';
    }
  };

  window.kjrSentrySaveToken = function() {
    var val = (document.getElementById('sentry-token-input') || {}).value;
    if (!val || !val.trim()) return;
    localStorage.setItem('_sentryToken', val.trim());
    _orgSlug = null;
    kjrSentryLoad();
  };

  window.kjrSentryDisconnect = async function() {
    if (!await kjrConfirm('Remove stored Sentry token?', {ok:'Disconnect', danger:true})) return;
    localStorage.removeItem('_sentryToken');
    _orgSlug = null;
    var badge = document.getElementById('sentry-badge');
    if (badge) badge.style.display = 'none';
    kjrSentryLoad();
  };

  // Close on Escape
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && document.getElementById('sentry-drawer').classList.contains('open')) {
      closeSentryPanel();
    }
  });
})();

// =========== EXCEL EXPORT (v3.15) ===========
// One workbook, one sheet per data tab, house-formatted (Lexend, bold+frozen+
// filtered headers, SGD/USD currency, dd/mm/yyyy dates, right-aligned numbers).
// READ-ONLY: this module only ever reads DB.* - it never mutates a row, never
// calls markDirty/saveAllToSupabase. Sale rows are copied (Object.assign) before
// the margin field is replaced, so the live DB.sales array is untouched.

// ── Lazy-load ExcelJS on first use, cache the promise so a second click
// doesn't re-inject the script. Never throws past this - a failed load
// toasts and the caller aborts.
let _kjrExcelJsPromise = null;
function _kjrLoadExcelJs() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (_kjrExcelJsPromise) return _kjrExcelJsPromise;
  _kjrExcelJsPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.onload = () => {
      if (window.ExcelJS) resolve(window.ExcelJS);
      else reject(new Error('ExcelJS did not initialise'));
    };
    s.onerror = () => reject(new Error('Failed to load ExcelJS from CDN'));
    document.head.appendChild(s);
  }).catch(err => {
    _kjrExcelJsPromise = null; // allow a retry on the next click
    throw err;
  });
  return _kjrExcelJsPromise;
}

// ── Header label overrides - camelCase key → house label where a plain
// title-case split would read wrong (acronyms, currency-tagged fields, etc).
const _KJR_XLSX_LABEL_OVERRIDES = {
  ebayUrl: 'eBay URL', carousellUrl: 'Carousell URL', certNo: 'Cert No',
  priceUsd: 'Price (US$)', freightSgd: 'Freight (S$)', totalSgd: 'Total (S$)',
  inventoryId: 'Inventory ID', inventoryTable: 'Inventory Table',
  targetTable: 'Target Table', priceAlert: 'Price Alert',
  id: 'ID', qty: 'Qty',
  // Sales sheet's computed replacement for the raw `margin` string field -
  // header must read "Margin", not the internal key name.
  marginFraction: 'Margin',
};
// camelCase / snake_case key → "Title Case" label, honouring the override map.
function _kjrXlsxLabel(key) {
  if (_KJR_XLSX_LABEL_OVERRIDES[key]) return _KJR_XLSX_LABEL_OVERRIDES[key];
  const spaced = String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return spaced.replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

// ── Column format buckets, matched by field key.
// NOTE: `declared` is deliberately NOT in this set even though an earlier
// spec listed it as currency - it's actually the eBay pipeline's "declared on
// customs form" Yes/No/N/A flag (see kjrOpenEbayModal's declaredOpts / the
// declared-cycle toggle in renderEbayPurchases), not a money amount anywhere
// in the data model. Formatting it as "S$"#,##0.00 would silently turn "Yes"
// into "S$0.00" in the export. It's left as plain text (the default bucket).
const _KJR_XLSX_SGD_KEYS = new Set(['listPrice','costPrice','marketPrice','totalCollected','shippingCost','profit','fees','totalPrice','unitPrice','freightSgd','totalSgd']);
const _KJR_XLSX_USD_KEYS = new Set(['priceUsd']);
const _KJR_XLSX_DATE_KEYS = new Set(['datePurchased','dateListed','dateSold','date']);
const _KJR_XLSX_INT_KEYS = new Set(['qty','grade']);
const _KJR_XLSX_PCT_KEYS = new Set(['marginFraction','roiPct']);

// Parse a stored date value into a real Date for Excel via the app's strict
// date helper. Invalid values stay blank rather than showing "Invalid Date".
function _kjrXlsxParseDate(val) {
  if (val == null || val === '') return null;
  const ms = dateToMs(val);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

// Apply per-column number format + alignment, then set the header row's own
// style AFTER (assigning ws.getColumn(n).font/alignment/numFmt clobbers the
// header cell in that column, since a column-level style applies to every
// cell in the column including row 1 - so header bold/fill must be re-applied
// last, and its numFmt cleared back to General or the header text can round-trip
// through a numeric format on reopen).
function _kjrXlsxFormatSheet(ws, keys) {
  const lexendFont = { name: 'Lexend', size: 11 };
  keys.forEach((key, idx) => {
    const col = ws.getColumn(idx + 1);
    col.font = lexendFont;
    if (_KJR_XLSX_SGD_KEYS.has(key)) {
      col.numFmt = '"S$"#,##0.00';
      col.alignment = { horizontal: 'right' };
    } else if (_KJR_XLSX_USD_KEYS.has(key)) {
      col.numFmt = '"US$"#,##0.00';
      col.alignment = { horizontal: 'right' };
    } else if (_KJR_XLSX_PCT_KEYS.has(key)) {
      col.numFmt = '0.0%';
      col.alignment = { horizontal: 'right' };
    } else if (_KJR_XLSX_DATE_KEYS.has(key)) {
      col.numFmt = 'dd/mm/yyyy';
      col.alignment = { horizontal: 'left' };
    } else if (_KJR_XLSX_INT_KEYS.has(key)) {
      // grade can be a half-step (PSA/CGC 9.5) - don't round it to an int
      col.numFmt = (key === 'grade') ? '0.#' : '0';
      col.alignment = { horizontal: 'right' };
    } else {
      col.alignment = { horizontal: 'left' };
    }
    // Auto-size, capped so one long note/URL doesn't blow the sheet out.
    const headerLen = _kjrXlsxLabel(key).length;
    let maxLen = headerLen;
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cell = row.getCell(idx + 1);
      const v = cell.value;
      const len = (v == null) ? 0 : (v instanceof Date ? 10 : String(v.text != null ? v.text : v).length);
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(Math.max(maxLen + 2, 10), 40);
  });
  // Re-assert header row style AFTER the per-column pass above, which
  // clobbers row 1 (see comment above _kjrXlsxFormatSheet).
  const header = ws.getRow(1);
  header.eachCell(cell => {
    cell.font = { name: 'Lexend', size: 11, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8E8E8' } };
    cell.numFmt = 'General';
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: keys.length } };
}

// Build one sheet from an array of {key,label} column defs and an array of
// plain row objects. Always writes the header row, even for an empty dataset.
function _kjrXlsxAddSheet(workbook, sheetName, columns, rows) {
  const ws = workbook.addWorksheet(sheetName);
  ws.columns = columns.map(c => ({ header: c.label, key: c.key }));
  rows.forEach(r => {
    const rowData = {};
    columns.forEach(c => {
      let v = r[c.key];
      if (_KJR_XLSX_DATE_KEYS.has(c.key)) {
        rowData[c.key] = _kjrXlsxParseDate(v); // null → genuinely blank cell
      } else if (_KJR_XLSX_PCT_KEYS.has(c.key)) {
        rowData[c.key] = (v == null || v === '') ? null : Number(v);
      } else if (_KJR_XLSX_SGD_KEYS.has(c.key) || _KJR_XLSX_USD_KEYS.has(c.key) || _KJR_XLSX_INT_KEYS.has(c.key)) {
        rowData[c.key] = (v == null || v === '') ? null : (Number(v) || 0);
      } else {
        rowData[c.key] = (v == null) ? '' : v;
      }
    });
    ws.addRow(rowData);
  });
  _kjrXlsxFormatSheet(ws, columns.map(c => c.key));
  return ws;
}

// ── Column defs per sheet, built from {key,label} pairs so _kjrXlsxAddSheet
// stays generic. Cross-checked against the current exportCSV()/KJR_*_FIELDS
// field lists (v3.15 - post pricing-rework): Singles/Slabs additionally carry
// tcgdexId (the resolved TCGdex card id, added by the Market Price rework) -
// kept in the export so a re-import can skip the resolve step, same reason
// exportCSV() already includes it.
function _kjrXlsxCols(keys) { return keys.map(key => ({ key, label: _kjrXlsxLabel(key) })); }

const _KJR_XLSX_SINGLES_KEYS = ['id','name','set','language','type','condition','qty','listPrice','costPrice','marketPrice','status','datePurchased','priceAlert','ebayUrl','carousellUrl','tcgdexId','notes'];
const _KJR_XLSX_SLABS_KEYS   = ['id','name','grader','grade','certNo','rank','listPrice','costPrice','marketPrice','dateListed','status','priceAlert','ebayUrl','carousellUrl','tcgdexId','notes'];
const _KJR_XLSX_SALES_KEYS   = ['id','dateSold','product','buyer','costPrice','totalCollected','shippingCost','profit','marginFraction','inventoryId','inventoryTable','fees'];
const _KJR_XLSX_EBAY_FALLBACK_KEYS = ['id','date','status','product','tracking','declared','priceUsd','freightSgd','totalSgd','targetTable'];

// eBay pipeline sheet uses the union of keys actually present across every
// row (rows are a grab-bag of manually-added + AI-imported purchases with
// varying fields), with id/date/status/product floated to the front so the
// sheet reads the same way the in-app table does. Falls back to a fixed key
// list when the array is empty, so the sheet still gets a sensible header row.
function _kjrXlsxEbayKeys(rows) {
  if (!rows.length) return _KJR_XLSX_EBAY_FALLBACK_KEYS.slice();
  const front = ['id', 'date', 'status', 'product'];
  const seen = new Set(front);
  const rest = [];
  rows.forEach(r => {
    Object.keys(r).forEach(k => {
      if (!seen.has(k)) { seen.add(k); rest.push(k); }
    });
  });
  return front.concat(rest);
}

// Sales sheet: replace the raw `margin` string (e.g. "45%") with a computed
// fraction so Excel can format/sort it as a real percentage. Row is a copy
// (Object.assign) - the live DB.sales objects are never touched.
function _kjrXlsxSalesRows() {
  return (DB.sales || []).map(s => {
    const totalCollected = parseFloat(s.totalCollected) || 0;
    const profit = parseFloat(s.profit);
    const marginFraction = totalCollected > 0 && !isNaN(profit) ? (profit / totalCollected) : null;
    return Object.assign({}, s, { marginFraction });
  });
}

// Summary sheet - destructures computeDashboardStats() (app.js) so it never
// duplicates Dashboard maths. Currency rows use the SGD format, ROI and the
// export timestamp are their own rows since they don't share a format bucket
// with anything else on this sheet.
function _kjrXlsxAddSummarySheet(workbook) {
  const stats = computeDashboardStats();
  const ws = workbook.addWorksheet('Summary');
  ws.columns = [
    { header: 'Metric', key: 'metric' },
    { header: 'Value', key: 'value' },
  ];
  const currencyRows = [
    ['Total Cost Basis', stats.totalInvCost],
    ['Total Market Value (Singles + Slabs)', stats.totalMktValue],
    ['Unrealised P/L (Singles + Slabs)', stats.unrealisedPL],
    ['Realised Profit (All-Time)', stats.allTimeProfit],
  ];
  const integerRows = [
    ['Singles Available', stats.singlesAvail],
    ['Singles Sold', stats.singlesSold],
    ['Slabs Available', stats.slabsAvail],
    ['Slabs Sold', stats.slabsSold],
    ['Sealed Items In Stock', stats.sealedItemCount],
    ['Grand Total Items', stats.grandItemCount],
  ];
  currencyRows.forEach(([metric, value]) => {
    const row = ws.addRow({ metric, value });
    const cell = row.getCell(2);
    cell.numFmt = '"S$"#,##0.00';
    cell.alignment = { horizontal: 'right' };
  });
  {
    const row = ws.addRow({ metric: 'Realised ROI', value: stats.roiPct == null ? null : stats.roiPct / 100 });
    const cell = row.getCell(2);
    cell.numFmt = '0.0%';
    cell.alignment = { horizontal: 'right' };
  }
  integerRows.forEach(([metric, value]) => {
    const row = ws.addRow({ metric, value });
    const cell = row.getCell(2);
    cell.numFmt = '0';
    cell.alignment = { horizontal: 'right' };
  });
  ws.addRow({ metric: 'Export Generated At', value: new Date().toLocaleString('en-SG') });
  // Metric column left-aligned text, value column already set per-row above -
  // apply the header/frozen/filter/font pass without the SGD/date/int auto-
  // detection (this sheet's formats are set explicitly per row, not by key).
  ws.getColumn(1).font = { name: 'Lexend', size: 11 };
  ws.getColumn(1).alignment = { horizontal: 'left' };
  ws.getColumn(2).font = { name: 'Lexend', size: 11 };
  let maxLen = 'Metric'.length;
  ws.eachRow({ includeEmpty: false }, row => {
    const v = row.getCell(1).value;
    if (v && String(v).length > maxLen) maxLen = String(v).length;
  });
  ws.getColumn(1).width = Math.min(maxLen + 2, 40);
  ws.getColumn(2).width = 24;
  const header = ws.getRow(1);
  header.eachCell(cell => {
    cell.font = { name: 'Lexend', size: 11, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8E8E8' } };
    cell.numFmt = 'General';
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 2 } };
  return ws;
}

// ── Entrypoint. Reads all live rows straight off DB.* (already trash-free -
// soft-deletes live in DB.trash, a separate table), builds one workbook with
// the 8 sheets in a fixed order, and downloads it. Never mutates DB, never
// calls markDirty/saveAllToSupabase - this is a read-only reporting export.
async function exportXlsx() {
  try {
    const ExcelJS = await _kjrLoadExcelJs();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Kujira Collectibles';
    workbook.created = new Date();

    _kjrXlsxAddSummarySheet(workbook);
    _kjrXlsxAddSheet(workbook, 'Singles', _kjrXlsxCols(_KJR_XLSX_SINGLES_KEYS), DB.singles || []);
    _kjrXlsxAddSheet(workbook, 'Slabs', _kjrXlsxCols(_KJR_XLSX_SLABS_KEYS), DB.slabs || []);
    _kjrXlsxAddSheet(workbook, 'Sales', _kjrXlsxCols(_KJR_XLSX_SALES_KEYS), _kjrXlsxSalesRows());
    {
      const ebayRows = DB.ebayPurchases || [];
      _kjrXlsxAddSheet(workbook, 'eBay pipeline', _kjrXlsxCols(_kjrXlsxEbayKeys(ebayRows)), ebayRows);
    }
    _kjrXlsxAddSheet(workbook, 'ETBs', KJR_ETB_FIELDS.map(f => ({ key: f.key, label: f.label })), DB.etbs || []);
    _kjrXlsxAddSheet(workbook, 'Booster Boxes', KJR_BB_FIELDS.map(f => ({ key: f.key, label: f.label })), DB.boosterBoxes || []);
    _kjrXlsxAddSheet(workbook, 'Booster Packs', KJR_BP_FIELDS.map(f => ({ key: f.key, label: f.label })), DB.boosterPacks || []);

    const buffer = await workbook.xlsx.writeBuffer();
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    dl(`Collectibles Export ${dd}-${mm}-${yyyy}.xlsx`, buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  } catch (e) {
    toastError('Excel export failed: ' + (e && e.message ? e.message : e));
  }
}

// ═════════════ Card art cache, Grid view and drawn slabs (v3.69) ═════════════
// Redesign Step 2. Card images come from TCGdex: every card object carries an `image`
// base URL and `<base>/low.webp` is a small thumbnail. The base is kept in a LOCAL map
// (localStorage `kjr_card_images`: tcgdexId -> base URL, or {miss:'YYYY-MM-DD'}), never on
// a synced row and never with markDirty, so phantom sync conflicts cannot come back
// (see the v3.26 note in CLAUDE.md). Bases arrive two ways, both free:
//   1. piggyback: fetchPriceFromTcgdex and the launch intro already fetch /cards/{id},
//      they hand us data.image
//   2. lazy backfill: for rows ON SCREEN with no base yet, an IntersectionObserver queues
//      a lookup, at most 6 at once and about 50ms apart, skipped offline (v3.83, was 3 and 150ms)
// Rendering itself never fetches. Slabs carry no tcgdexId, so an English or Japanese slab with a card
// number is resolved on a SHALLOW COPY (resolveTcgdexId writes onto what it is given) and
// the link is kept in `kjr_slab_card_ids`. A row with no id, a miss (retried after 7 days)
// or an image that fails to load shows the dimmed whale. Nothing here guesses.
// v3.83: an art slot is in one of three looks, never ambiguous (kjrArtSet): loading (a shimmer: a lookup is queued or running for
// it, or its picture is on the way), no art (the dimmed whale with a name for assistive tech) and loaded (the picture fades in).
// The picture asks TCGdex for CORS (crossorigin=anonymous, it sends access-control-allow-origin: *), so sw.js can cache it under
// its real size in `kujira-card-art`, and the learned bases are written to localStorage once per burst, not once per card.
// v3.80: a Japanese single with no tcgdexId gets an art-only lookup too (resolveTcgdexId opts.art, which since v4.1 asks the
// Worker's /resolve: the Japanese species name, the exact localId, set narrowing, a unique hit only). On a hit the id is written onto the row ONCE
// with markDirty, as the English price lane does, and the image is drawn. Its misses live in the same `kjr_slab_card_ids` map
// under "s:<id>". Nothing here makes a price call. Since v3.89 the id this writes is what lets the Japanese price lane (PPT) take the card, a
// Japanese single with no id stays manual until this finds one or it is typed in.
// v3.82: only an answer is cached as a miss, in either language. A request that is rejected, times out or comes back with an HTTP error
// other than 404 (5xx, 429, 403) is "could not tell": cooled down for a minute in this session (kjrImgUnanswered, kjrImgCoolDown),
// asked again next session, never written to the map. The 7-day misses are a 404, an empty or ambiguous candidate list, and a card
// page with no usable image.
// v4.4: lookups no longer wait for a row to scroll into view. An English single with a card number and no id gets the same art-only lookup
// a Japanese one has had since v3.80 (a sealed promo with a number, "Eevee 173 (Sealed)", is a card like any other), and a bulk lot
// ("Energy cards holo (11)") never does (kjrIsLotRow). kjrArtBackfill, started from kjrStartOwnerApp about 12 seconds after load, queues
// every Singles and Slabs row that still needs a lookup with no element, and kjrArtBackfillRows queues the rows a save, a Smart Add, an
// import or an eBay completion has just added, ahead of that backlog. A background job runs at most 2 at once and 400ms after any other
// start, and only while nothing else is writing rows (a price pass, a bulk refresh, its question, a hand lookup), the tab is visible and the
// sync pull has landed. A job a visible row has attached itself to is picked before any background one, at the viewport's own 6 and 50ms.
var KJR_IMG_KEY = 'kjr_card_images';
var KJR_SLAB_LINK_KEY = 'kjr_slab_card_ids';
var KJR_IMG_HOST = 'https://assets.tcgdex.net/';
var KJR_IMG_MISS_DAYS = 7;
var KJR_IMG_MAX_ENTRIES = 4000;
var KJR_IMG_CONCURRENCY = 6;
var KJR_IMG_GAP_MS = 50;
var KJR_IMG_BG_CONCURRENCY = 2; // v4.4: background (backfill) lookups at once, on top of the viewport's own 6
var KJR_IMG_BG_GAP_MS = 400;    // and the least time between the start of any lookup and the start of a background one
var KJR_ART_RETRY_MS = 5000;    // a backfill that stood down looks again after this long, doubling each time up to KJR_ART_RETRY_MAX_MS
var KJR_ART_RETRY_MAX_MS = 60000;
var KJR_ART_PASSES = 2;         // after its first pass the backfill goes over what a failed lookup left behind at most this many times a session
var KJR_IMG_COOL_MS = 60000;   // a failed lookup is not retried for a minute (this session only)
var KJR_IMG_PAUSE_MS = 30000;  // three failures in a row pause the whole queue for 30 seconds
var KJR_IMG_SAVE_MS = 500;     // the image map is written once learning settles for this long, and at once when the page hides
var KJR_IMG_AHEAD = '900px 0px'; // how far from the viewport a lazy thumbnail or tile is told to start loading
var KJR_IMG_SEEN_MAX = 2500;
var KJR_ART_NONE = 'No image yet';
var KJR_ART_FAIL = 'Image could not load';

var _kjrImgMem = null;        // parsed kjr_card_images, loaded on first use
var _kjrImgDirty = false;     // _kjrImgMem holds entries localStorage does not have yet
var _kjrImgSaveTimer = 0;
var _kjrSlabMem = null;       // parsed kjr_slab_card_ids, loaded on first use
var _kjrImgBroken = Object.create(null); // session only: image URLs that failed to load
var _kjrImgSeen = Object.create(null);   // session only: image URLs that finished loading, so a redraw shows them at once
var _kjrImgSeenN = 0;
var _kjrImgCool = Object.create(null);   // session only: job key -> do not retry before this time
var _kjrImgIO = Object.create(null);     // table -> IntersectionObserver
var _kjrImgAheadIO = Object.create(null); // table -> IntersectionObserver that wakes lazy pictures early
var _kjrImgQ = { jobs: [], byKey: Object.create(null), active: 0, activeBg: 0, lastStart: 0, timer: 0, timerAt: 0, pauseUntil: 0, fails: 0 };
var _kjrArtBf = { started: false, pulled: false, timer: 0, tries: 0, passes: 0 }; // the backfill: begun, the sync pull seen landed, its retry timer, how often it stood down in a row, passes after the first

function kjrOnline() { return typeof navigator === 'undefined' || navigator.onLine !== false; }
function kjrImgToday() { return new Date().toISOString().slice(0, 10); }
// A miss counts for 7 days from its stamp. A stamp that is malformed or more than a day
// ahead of the clock counts as expired, so a bad value can never block a lookup for good.
function kjrImgMissFresh(stamp) {
  if (typeof stamp !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return false;
  var t = Date.parse(stamp + 'T00:00:00Z');
  if (!isFinite(t)) return false;
  var age = Date.now() - t;
  return age > -86400000 && age < KJR_IMG_MISS_DAYS * 86400000;
}
// English ids are stored bare, the way the pricing code holds them ("swsh7-215"). Other
// languages get a prefix ("ja:SV2a-001"), so two printings that share an id never swap art.
function kjrCardImageKey(tcgdexId, lang) {
  var id = String(tcgdexId == null ? '' : tcgdexId).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(id)) return '';
  var l = lang ? String(lang) : 'en';
  return l === 'en' ? id : l + ':' + id;
}
// The id typed on a row (tcgdexId), trimmed, '' when it has none.
function _kjrTypedId(row) { return String(row.tcgdexId == null ? '' : row.tcgdexId).trim(); }
// The TCGdex language of a row's language value, 'en' where the app's resolver is not loaded.
function _kjrTcgdexLang(language) { return typeof _tcgdexLang === 'function' ? _tcgdexLang(language) : 'en'; }
// A stored JSON object map, parsed. A blank, unreadable or non-object value (an array included) reads as an empty map.
function _kjrParseObjMap(raw) {
  try {
    var parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch (e) { /* unreadable, start empty */ }
  return {};
}
function kjrImgMapLoad() {
  if (_kjrImgMem) return _kjrImgMem;
  var raw = null;
  try { raw = localStorage.getItem(KJR_IMG_KEY); } catch (e) { /* storage blocked, start empty */ }
  _kjrImgMem = _kjrParseObjMap(raw);
  return _kjrImgMem;
}
// Cache only. Learning bases comes in bursts (a screenful of lookups answers within a second or two) and the whole map, up to 4000
// entries, is rewritten each time, so a change only marks the map dirty and the write goes out once the burst has been quiet for
// KJR_IMG_SAVE_MS. kjrImgMapFlush writes at once and is what pagehide and a hidden tab call, so nothing learned waits on the timer
// past the moment the page can go away. If storage is blocked or full the map still serves this session from memory.
function kjrImgMapSave() {
  _kjrImgDirty = true;
  if (!_kjrImgSaveTimer) _kjrImgSaveTimer = setTimeout(kjrImgMapFlush, KJR_IMG_SAVE_MS);
  return true;
}
function kjrImgMapFlush() {
  if (_kjrImgSaveTimer) { clearTimeout(_kjrImgSaveTimer); _kjrImgSaveTimer = 0; }
  if (!_kjrImgDirty || !_kjrImgMem) return false; // nothing waiting (a map dropped by a storage event has nothing of ours in it)
  try { localStorage.setItem(KJR_IMG_KEY, _storageJson(_kjrImgMem)); _kjrImgDirty = false; return true; } catch (e) { return false; }
}
// Another tab wrote the map while this one still held unwritten entries: keep ours on top of theirs, so neither side loses an
// answer. A miss of ours never replaces an image of theirs. The merged map is written at the next flush.
function kjrImgMapMerge(raw) {
  var theirs = _kjrParseObjMap(raw);
  var mine = _kjrImgMem || {};
  Object.keys(mine).forEach(function (k) {
    if (k === '__proto__') return;
    var tb = kjrImgEntryBase(theirs[k]);
    if (tb && !kjrImgEntryBase(mine[k])) return;
    // the same picture, and theirs also learned its set while ours has only the base: keep theirs
    if (tb && tb === kjrImgEntryBase(mine[k]) && typeof theirs[k] === 'object' && typeof mine[k] !== 'object') return;
    theirs[k] = mine[k];
  });
  _kjrImgMem = theirs;
}
function kjrImgRoom(m, key) {
  if (Object.prototype.hasOwnProperty.call(m, key)) return true;
  var keys = Object.keys(m);
  if (keys.length < KJR_IMG_MAX_ENTRIES) return true;
  var dropped = 0;
  keys.forEach(function (k) {
    var v = m[k];
    if (v && typeof v === 'object' && !kjrImgEntryBase(v) && !kjrImgMissFresh(v.miss)) { delete m[k]; dropped++; }
  });
  return keys.length - dropped < KJR_IMG_MAX_ENTRIES;
}
// Only an https URL on the TCGdex asset host is ever stored or used as an <img> source.
function kjrCleanImageBase(v) {
  if (typeof v !== 'string') return '';
  var s = v.trim().replace(/\/+$/, '');
  if (s.length > 200) return '';
  return /^https:\/\/assets\.tcgdex\.net\/[A-Za-z0-9._\/-]+$/.test(s) ? s : '';
}
// An entry of the map holds a picture in one of two shapes (v4.4): the plain base string every entry was until then, and still is for a card
// whose set was not learned with it, or { b: base, s: set name, y: release year } with s and y each optional. kjrImgEntryBase reads either
// one, and '' for anything else (a miss, a tampered value, a number).
function kjrImgEntryBase(v) {
  if (v && typeof v === 'object') return kjrCleanImageBase(v.b);
  return kjrCleanImageBase(v);
}
// A set name as it is kept and printed: one line, control characters gone, at most 80 characters. '' for anything that is not text.
function kjrCleanSetName(v) {
  if (typeof v !== 'string') return '';
  var s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 80 ? s.slice(0, 80).trim() : s;
}
// A release year: a whole number from 1996 (the first Pokemon set) to next year, else 0. Text of four digits counts.
function kjrCleanYear(v) {
  var n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d{4}$/.test(v.trim()) ? parseInt(v, 10) : NaN);
  return n === Math.floor(n) && n >= 1996 && n <= new Date().getFullYear() + 1 ? n : 0;
}
// What a TCGdex card object says about its set: { s, y } (either may be '' or 0), null when it says neither. The card endpoint carries
// set.name and, checked live 14/12/2026, no release date, so the year is read only where one is present (set.releaseDate or releaseDate,
// "YYYY-MM-DD") and most entries learn a set name alone. Nothing is guessed from the set id.
function kjrCardMetaFrom(card) {
  if (!card || typeof card !== 'object') return null;
  var set = card.set && typeof card.set === 'object' ? card.set : null;
  var s = kjrCleanSetName(set && set.name);
  var rd = set && typeof set.releaseDate === 'string' ? set.releaseDate : (typeof card.releaseDate === 'string' ? card.releaseDate : '');
  var y = kjrCleanYear(/^\d{4}(-|$)/.test(rd) ? rd.slice(0, 4) : '');
  return s || y ? { s: s, y: y } : null;
}
function kjrCardImageBase(tcgdexId, lang) {
  var key = kjrCardImageKey(tcgdexId, lang);
  if (!key) return '';
  var m = kjrImgMapLoad();
  if (!Object.prototype.hasOwnProperty.call(m, key)) return '';
  return kjrImgEntryBase(m[key]);
}
// What the map learned about the set of the card under a map key (kjrCardImageKey, the key a 'hit' state carries): { set, year } with
// either '' when unknown, or null when it learned neither, the entry is a plain base or a miss, or there is none. Local only, never a data row.
function kjrCardMetaByKey(key) {
  var m = kjrImgMapLoad();
  if (!key || !Object.prototype.hasOwnProperty.call(m, key)) return null;
  var v = m[key];
  if (!v || typeof v !== 'object' || !kjrCleanImageBase(v.b)) return null;
  var s = kjrCleanSetName(v.s), y = kjrCleanYear(v.y);
  return s || y ? { set: s, year: y ? String(y) : '' } : null;
}
function kjrCardMeta(tcgdexId, lang) {
  var key = kjrCardImageKey(tcgdexId, lang);
  return key ? kjrCardMetaByKey(key) : null;
}
function kjrCardImageMissed(tcgdexId, lang) {
  var key = kjrCardImageKey(tcgdexId, lang);
  if (!key) return false;
  var m = kjrImgMapLoad();
  if (!Object.prototype.hasOwnProperty.call(m, key)) return false;
  var v = m[key];
  return !!(v && typeof v === 'object' && kjrImgMissFresh(v.miss));
}
function kjrCardImageUrl(base, size) { return base + '/' + (size === 'high' ? 'high' : 'low') + '.webp'; }
// card (optional, v4.4): the TCGdex card object the base came from, the same response the queue and the price lane already fetched. When it
// names its set (kjrCardMetaFrom) the entry is kept as { b, s, y } so a slab label can print the set, otherwise it stays the plain base string
// exactly as before. A later call that brings no set never drops what an earlier one learned for the same picture, and one that brings a
// set fills in what the entry lacked.
function kjrRememberCardImage(tcgdexId, imageBase, lang, card) {
  try {
    var key = kjrCardImageKey(tcgdexId, lang);
    var base = kjrCleanImageBase(imageBase);
    if (!key || !base) return false;
    var m = kjrImgMapLoad();
    var own = Object.prototype.hasOwnProperty.call(m, key) ? m[key] : undefined;
    var meta = kjrCardMetaFrom(card);
    var next = base;
    if (own && typeof own === 'object' && kjrImgEntryBase(own) === base) {
      // the same picture, kept with its set: merge what is new into it
      var s = (meta && meta.s) || kjrCleanSetName(own.s), y = (meta && meta.y) || kjrCleanYear(own.y);
      if (s || y) { next = { b: base }; if (s) next.s = s; if (y) next.y = y; }
    } else if (meta) {
      next = { b: base };
      if (meta.s) next.s = meta.s;
      if (meta.y) next.y = meta.y;
    }
    if (typeof next === 'string' ? own === next : (own && typeof own === 'object' && own.b === next.b && own.s === next.s && own.y === next.y)) return true;
    if (!kjrImgRoom(m, key)) return false;
    m[key] = next;
    kjrImgMapSave();
    kjrApplyArt([key]); // draw it on any placeholder already on the page
    return true;
  } catch (e) { return false; }
}
function kjrRememberCardImageMiss(tcgdexId, lang) {
  try {
    var key = kjrCardImageKey(tcgdexId, lang);
    if (!key) return false;
    var m = kjrImgMapLoad();
    if (kjrImgEntryBase(m[key])) return false; // never replace a known image with a miss
    if (!kjrImgRoom(m, key)) return false;
    m[key] = { miss: kjrImgToday() };
    kjrImgMapSave();
    return true;
  } catch (e) { return false; }
}

// ── Slab -> card link (kjr_slab_card_ids). Most slab rows have no tcgdexId, so the id found by
// resolveTcgdexId on a copy is remembered here: slabId -> {id, n} or {miss, n}, where n is
// the signature it was resolved for (kjrSlabSig). An edit to the name, language or set no longer
// matches and resolves again. A slab's own tcgdexId always wins over any link.
function kjrSlabMapLoad() {
  if (_kjrSlabMem) return _kjrSlabMem;
  var raw = null;
  try { raw = localStorage.getItem(KJR_SLAB_LINK_KEY); } catch (e) { /* storage blocked, start empty */ }
  _kjrSlabMem = _kjrParseObjMap(raw);
  return _kjrSlabMem;
}
function kjrSlabMapSave() {
  try { localStorage.setItem(KJR_SLAB_LINK_KEY, _storageJson(_kjrSlabMem || {})); return true; } catch (e) { return false; }
}
// The signature is the name and language, plus the set once the row has one ("Charizard 4|en|set:Base Set"), because the set
// now steers the resolve (resolveTcgdexId's opts.set). A slab with no set keeps the old "name|lang" form: the rule resolves it
// exactly as before, so its link stays good and costs no request. A link the old rule made for a slab that has a set no longer
// matches, so that slab is looked up again (the image map, keyed by card id, is left alone). It also keeps two slabs that share
// a name but not a set from borrowing each other's link (kjrSlabLinkBySig).
function kjrSlabSig(slab) {
  var lang = _kjrTcgdexLang(slab && slab.language);
  var set = String(slab && slab.set || '').trim();
  return String(slab && slab.name || '').trim() + '|' + lang + (set ? '|set:' + set : '');
}
// The row of a table ('slabs' or 'singles') for a placeholder's or a job's id, or null once it is gone.
function _kjrArtRow(table, sid) {
  var rows = (typeof DB !== 'undefined' && DB && Array.isArray(DB[table])) ? DB[table] : [];
  for (var i = 0; i < rows.length; i++) { if (rows[i] && String(rows[i].id) === String(sid)) return rows[i]; }
  return null;
}
function kjrSlabRow(sid) { return _kjrArtRow('slabs', sid); }
function kjrSlabLinkState(slab) {
  if (!slab || slab.id == null) return { state: 'none' };
  var m = kjrSlabMapLoad(), sid = String(slab.id);
  if (!Object.prototype.hasOwnProperty.call(m, sid)) return { state: 'none' };
  var v = m[sid];
  if (!v || typeof v !== 'object' || v.n !== kjrSlabSig(slab)) return { state: 'none' };
  if (typeof v.id === 'string' && kjrCardImageKey(v.id, 'en')) return { state: 'id', id: v.id };
  if (kjrImgMissFresh(v.miss)) return { state: 'miss' };
  return { state: 'none' };
}
function kjrSlabLinkSet(slabId, sig, tcgdexId) {
  try {
    var sid = String(slabId == null ? '' : slabId);
    if (!sid || sid === '__proto__' || sid.length > 80) return false;
    var m = kjrSlabMapLoad();
    if (!Object.prototype.hasOwnProperty.call(m, sid) && Object.keys(m).length >= KJR_IMG_MAX_ENTRIES) {
      // full: forget links for slabs that no longer exist, then give up quietly if still full
      var live = {};
      ((typeof DB !== 'undefined' && DB && DB.slabs) || []).forEach(function (r) { if (r) live[String(r.id)] = 1; });
      ((typeof DB !== 'undefined' && DB && DB.singles) || []).forEach(function (r) { if (r) live['s:' + String(r.id)] = 1; });
      Object.keys(m).forEach(function (k) { if (!live[k]) delete m[k]; });
      if (Object.keys(m).length >= KJR_IMG_MAX_ENTRIES) return false;
    }
    m[sid] = tcgdexId ? { id: String(tcgdexId), n: sig } : { miss: kjrImgToday(), n: sig };
    kjrSlabMapSave();
    return true;
  } catch (e) { return false; }
}
// An identical slab (same name and language) that already resolved saves a request.
function kjrSlabLinkBySig(sig) {
  var m = kjrSlabMapLoad();
  var ids = Object.keys(m);
  for (var i = 0; i < ids.length; i++) {
    var v = m[ids[i]];
    if (v && typeof v === 'object' && v.n === sig && typeof v.id === 'string' && kjrCardImageKey(v.id, 'en')) return v.id;
  }
  return '';
}

// ── Japanese singles with no id (v3.80). A hit is written onto the row (tcgdexId), so the map only keeps a MISS, under "s:<id>"
// with the signature it was looked up for (name|lang|set, the slab signature), 7 days like every miss. A renamed or re-set row
// no longer matches it and is looked up again. A single's id can never collide with a slab's key, the "s:" prefix keeps them apart.
function kjrSingleRow(sid) { return _kjrArtRow('singles', sid); }
function kjrSingleMissFresh(row) {
  if (!row || row.id == null) return false;
  var m = kjrSlabMapLoad(), k = 's:' + String(row.id);
  if (!Object.prototype.hasOwnProperty.call(m, k)) return false;
  var v = m[k];
  return !!(v && typeof v === 'object' && v.n === kjrSlabSig(row) && kjrImgMissFresh(v.miss));
}
function kjrSingleMissSet(row) { return kjrSlabLinkSet('s:' + String(row.id), kjrSlabSig(row), null); }
// A row Dealer Desk controls is changed only by Dealer Desk, after the server confirms (kjrDealerWriteGuard). Art never writes one.
function kjrSingleDealerOwned(row) {
  try { return typeof kjrDealerControlledRow === 'function' && !!kjrDealerControlledRow('singles', row); } catch (e) { return false; }
}
// Write a resolved id onto a single, once, the way the English price lane does when it resolves a card: the row changes like any
// other edit (markDirty, then saveData). Name, set, language and every price field are left alone. _tcgdexResolvedName is the
// local-only "Resolved to" note the edit modal shows.
function kjrAdoptSingleId(row, id, cardName) {
  row.tcgdexId = id;
  if (cardName) row._tcgdexResolvedName = String(cardName);
  markDirty('singles', row.id);
  saveData();
}

// A bulk lot is no card: "Energy cards holo (11)", "Eevee set (10 cards)", "Random 25th anniversary stuff from 1 collectibles (55 cards)".
// The count in the name reads like a card number to _tcgdexNumber, so without this a lot would be sent off to be matched. Two shapes say
// lot: a count of cards ("(55 cards)", "50 cards", "(1 card)") and a name that ends in a bare bracketed count ("(11)"). A card number
// followed by a bracketed aside ("Eevee 173 (Sealed)", "Cleffa 20 (25th Anniversary)", "Mew ex 53 (Sealed)") is no lot. A pure read of
// the name, so it holds for any table, but only the singles branch of kjrArtState asks it: a slab is one graded card and is left alone.
function kjrIsLotRow(item) {
  var name = String(item && item.name != null ? item.name : '').trim();
  if (!name) return false;
  return /\(\s*\d+\s*cards?\s*\)/i.test(name) || /\b\d+\s*cards\b/i.test(name) || /\(\s*\d+\s*\)\s*$/.test(name);
}
// An English row: its language says EN or says nothing, the price lane's own test (_queueLaneFor). _kjrTcgdexLang folds every language
// TCGdex has no catalogue for (Indonesian, Korean...) into 'en', so the lane is told apart on the row's own tag, and those rows stay
// placeholders as they always were.
function kjrArtEnglishRow(item) {
  var l = String(item && item.language != null ? item.language : '').trim().toUpperCase();
  return l === '' || l === 'EN';
}
// The language tag (v4.4). A row whose language TCGdex has no catalogue for (Chinese, Indonesian, Korean...) can never get art, so its whale
// carries the language code under it and says why in words. Covered, and so left with the plain whale: blank, EN (kjrArtEnglishRow) and JP,
// with JA read as Japanese too. Anything else is tagged: capitals, letters and digits only, at most 4 characters, so a free-text language
// cannot overflow a thumbnail. '' when there is nothing to tag. Only a row with no id of its own is tagged (kjrArtState): a typed id that
// has no picture is missing one for another reason.
var KJR_ART_LANG_NAMES = { CN: 'Chinese', ID: 'Indonesian' };
function kjrArtLangTag(item) {
  var l = String(item && item.language != null ? item.language : '').trim().toUpperCase();
  if (!l || l === 'EN' || l === 'JP' || l === 'JA') return '';
  return l.replace(/[^A-Z0-9]/g, '').slice(0, 4);
}
// The words of a slot with no picture: a failed picture says so whatever the language, a tagged row says its language is not covered, the rest
// is "No image yet".
function kjrArtNoneLabel(why, tag) {
  if (why === 'fail') return KJR_ART_FAIL;
  if (tag) return 'No image, ' + (KJR_ART_LANG_NAMES[tag] || tag) + ' cards are not covered';
  return KJR_ART_NONE;
}

// ── What does this row show? 'hit' (a base is known), 'need' (a lookup may find one) or 'none'. A 'none' for a row with no id of its own and a
// language that is not covered also carries langTag (kjrArtLangTag).
function kjrArtState(item, table) {
  var none = { state: 'none' };
  if (!item) return none;
  var lang = _kjrTcgdexLang(item.language);
  var id = _kjrTypedId(item);
  if (!id) { var tag = kjrArtLangTag(item); if (tag) none = { state: 'none', langTag: tag }; }
  // Only a name with a card number can resolve (the same test the price lane uses).
  var resolvable = function () {
    return typeof _baseCardName === 'function' && typeof _tcgdexNumber === 'function' && !!(_baseCardName(item.name) && _tcgdexNumber(item.name));
  };
  // Slabs: English and Japanese resolve (v3.80), Chinese and the rest stay placeholders.
  if (!id && table === 'slabs' && (lang === 'en' || lang === 'ja') && item.id != null) {
    var link = kjrSlabLinkState(item);
    if (link.state === 'id') { id = link.id; }
    else if (link.state === 'miss') { return none; }
    else { return resolvable() ? { state: 'need', key: 'slab:' + item.id, slab: String(item.id), lang: lang } : none; }
  }
  // Raw singles with no id, Japanese (v3.80) or English (v4.4): an art-only lookup, never a price one. An English single used to wait for the
  // price lane to give it an id, and an English single that already has one keeps that path (the id below). Chinese and the rest stay
  // placeholders. A sealed promo that carries a card number ("Eevee 173 (Sealed)") is a card like any other, a bulk lot is not (kjrIsLotRow).
  if (!id && table === 'singles' && (lang === 'ja' || (lang === 'en' && kjrArtEnglishRow(item))) && item.id != null) {
    if (kjrSingleDealerOwned(item)) return none; // Dealer Desk owns the writes to its rows, a background id would change one
    if (kjrIsCustomCard(item)) return none; // a custom card has no match by design: no lookup, and no guessed id written onto it (one with an id of its own never gets here, it keeps its art)
    if (kjrIsLotRow(item)) return none; // a lot of cards is no card, its count only looks like a card number
    if (kjrSingleMissFresh(item)) return none;
    return resolvable() ? { state: 'need', key: 'single:' + item.id, single: String(item.id), lang: lang } : none;
  }
  var key = kjrCardImageKey(id, lang);
  if (!key) return none;
  var base = kjrCardImageBase(id, lang);
  if (base) return _kjrImgBroken[kjrCardImageUrl(base, 'low')] ? { state: 'none', why: 'fail' } : { state: 'hit', base: base, key: key };
  if (kjrCardImageMissed(id, lang)) return none;
  return { state: 'need', key: key, tcg: id, lang: lang };
}
// A state without a picture, as a slot reads it: its name, why (only a picture that failed to load carries one) and the language tag
// (only a row whose language is not covered carries one).
function kjrStateOf(st) {
  var o = { state: st.state };
  if (st.why) o.why = st.why;
  if (st.langTag) o.langTag = st.langTag;
  return o;
}
// The same question for a placeholder already on the page, from its data attributes alone.
function kjrSlotState(el) {
  var tcg = el.getAttribute('data-tcg') || '';
  var lang = el.getAttribute('data-lg') || 'en';
  var sid = el.getAttribute('data-slab') || '';
  var single = el.getAttribute('data-single') || '';
  if (!tcg && single) {
    // A single placeholder with no id yet (a Japanese row since v3.80, an English one since v4.4) asks the row as it is now: the id a
    // lookup wrote onto it, or a fresh miss, or still nothing. A row gone meanwhile stays blank.
    var srow = kjrSingleRow(single);
    if (!srow) return { state: 'none' };
    var sst = kjrArtState(srow, 'singles');
    return sst.state === 'hit' ? { state: 'hit', base: sst.base } : kjrStateOf(sst);
  }
  if (!tcg && sid) {
    // A slab placeholder asks the row as it is now, through kjrArtState: its own tcgdexId wins, and a link is used only while
    // its signature matches, so a link made for an older name, language or set is never drawn. A slab gone meanwhile stays blank.
    var row = kjrSlabRow(sid);
    if (!row) return { state: 'none' };
    var st = kjrArtState(row, 'slabs');
    return st.state === 'hit' ? { state: 'hit', base: st.base } : kjrStateOf(st);
  }
  if (!tcg) return { state: 'none' };
  var base = kjrCardImageBase(tcg, lang);
  if (base) return _kjrImgBroken[kjrCardImageUrl(base, 'low')] ? { state: 'none', why: 'fail' } : { state: 'hit', base: base };
  return kjrCardImageMissed(tcg, lang) ? { state: 'none' } : { state: 'need' };
}
// sz: 't' thumbnail (28x39), 'c' tile (low.webp), 'h' the card inspector's large art (high.webp, v3.72). The late fill
// in kjrApplyArt reads the size off the slot's data-sz, so a placeholder drawn as 'h' is filled with the large image.
// v3.83: crossorigin=anonymous, TCGdex answers every picture with access-control-allow-origin: *, and a CORS response is the one sw.js can cache
// under its real size (an opaque one is padded to megabytes in the storage quota). The page never reads the pixels. A refusal is retried
// once as a plain picture (kjrImgOnError). Thumbnails and tiles keep native lazy loading, because every row is on the page at once (no
// pagination, 788 singles and 159 slabs at the last count) and the observer below only gates LOOKUPS, so eager loading would fetch the lot
// on the first draw. kjrImgWatchAhead wakes the ones near the viewport early instead. The inspector's large art is what its open panel is for,
// so it loads at once with high priority: lazy there only waits for the sheet to slide into view.
function kjrImgSrc(base, sz) { return kjrCardImageUrl(base, sz === 'h' ? 'high' : 'low'); }
function kjrImgTag(base, sz) {
  var big = sz === 'c' || sz === 'h';
  var w = big ? 245 : 28, h = big ? 337 : 39;
  return '<img class="kjr-card-img" src="' + kjrEscape(kjrImgSrc(base, sz)) + '" width="' + w + '" height="' + h +
    '" alt="" ' + (sz === 'h' ? 'fetchpriority="high" ' : 'loading="lazy" ') + 'decoding="async" referrerpolicy="no-referrer" draggable="false" crossorigin="anonymous">';
}
// One art slot: the picture when a base is known, else a placeholder. A picture that has not been on screen yet this session starts in
// the loading look (the shimmer, aria-busy), one that has is drawn plainly, so a redraw never flashes. A placeholder that a lookup
// could still fill carries data-need plus what the lookup needs and the plain frame, kjrQueueCardImage gives it the shimmer once a
// lookup is really queued for it. Anything else is the whale with its name.
function kjrArtSlot(st, sz, cls) {
  var c = 'kjr-art ' + cls;
  if (st.state === 'hit') {
    var wait = !_kjrImgSeen[kjrImgSrc(st.base, sz)];
    return '<span class="' + c + (wait ? ' kjr-art-loading' : '') + '" data-sz="' + sz + '"' + (wait ? ' aria-busy="true"' : '') + '>' + kjrImgTag(st.base, sz) + '</span>';
  }
  if (st.state === 'need') {
    return '<span class="' + c + ' kjr-art-ph" data-sz="' + sz + '" data-need="1" data-ik="' + kjrEscape(st.key) + '" data-lg="' + kjrEscape(st.lang) + '"' +
      (st.tcg ? ' data-tcg="' + kjrEscape(st.tcg) + '"' : '') + (st.slab ? ' data-slab="' + kjrEscape(st.slab) + '"' : '') +
      (st.single ? ' data-single="' + kjrEscape(st.single) + '"' : '') + '></span>';
  }
  // A picture that failed to load this session says so, the same on a redraw. A row whose language is not covered carries its code (v4.4): the
  // stylesheet draws it under the whale from data-tag, and the name says why in words.
  var tag = st.why === 'fail' ? '' : kjrEscape(st.langTag || '');
  var label = kjrArtNoneLabel(st.why, tag);
  return '<span class="' + c + ' kjr-art-ph kjr-art-none' + (tag ? ' kjr-art-lang' : '') + '" data-sz="' + sz + '"' + (tag ? ' data-tag="' + tag + '"' : '') +
    ' role="img" aria-label="' + label + '" title="' + label + '"></span>';
}

// ── The three looks of an art slot. Classes plus aria, so a glance at the page says which one a slot is in:
//   loading  kjr-art-loading + aria-busy: a lookup is queued or running for it, or its picture is still on the way. Shimmers, and
//            the picture (if any) waits at opacity 0
//   none     kjr-art-none + role=img with a name: no id, a fresh miss, a lookup that could not answer, a picture that failed. The whale
//   loaded   neither: the picture shows, fading in as the loading class comes off
// kjr-art-ph keeps its old meaning, nothing is drawn here. why 'fail' words the name as a failure instead of "no image yet".
// tag (none only, v4.4): the language code of a row whose language is not covered. It adds kjr-art-lang and data-tag, which the stylesheet
// draws under the whale, and words the name as "not covered". A failed picture never carries one, and every other look takes it off.
function kjrArtSet(el, state, why, tag) {
  if (!el || !el.classList) return;
  try {
    var cl = el.classList;
    if (state === 'loading') {
      cl.remove('kjr-art-none'); cl.remove('kjr-art-lang'); cl.add('kjr-art-loading');
      el.removeAttribute('data-tag');
      el.setAttribute('aria-busy', 'true');
      el.removeAttribute('role'); el.removeAttribute('aria-label'); el.removeAttribute('title');
    } else if (state === 'none') {
      var code = why === 'fail' ? '' : String(tag || '');
      var label = kjrArtNoneLabel(why, code);
      cl.remove('kjr-art-loading'); cl.add('kjr-art-ph'); cl.add('kjr-art-none');
      if (code) { cl.add('kjr-art-lang'); el.setAttribute('data-tag', code); } else { cl.remove('kjr-art-lang'); el.removeAttribute('data-tag'); }
      el.removeAttribute('aria-busy');
      el.setAttribute('role', 'img'); el.setAttribute('aria-label', label); el.setAttribute('title', label);
    } else {
      cl.remove('kjr-art-loading'); cl.remove('kjr-art-none'); cl.remove('kjr-art-lang');
      el.removeAttribute('data-tag');
      el.removeAttribute('aria-busy'); el.removeAttribute('role'); el.removeAttribute('aria-label'); el.removeAttribute('title');
    }
  } catch (e) { /* a look is cosmetic, it must never break a render or a lookup */ }
}
function kjrImgSeenAdd(src) {
  if (!src) return;
  if (_kjrImgSeen[src]) return;
  if (++_kjrImgSeenN > KJR_IMG_SEEN_MAX) { _kjrImgSeen = Object.create(null); _kjrImgSeenN = 1; }
  _kjrImgSeen[src] = true;
}
// A picture the browser already holds is complete the moment it is in the page: show it now, not a frame later when its load event arrives.
function kjrArtCheck(slot) {
  try {
    var img = slot.querySelector('img.kjr-card-img');
    if (img && img.complete && img.naturalWidth > 0) { kjrImgSeenAdd(img.getAttribute('src')); kjrArtSet(slot, 'loaded'); }
  } catch (e) { /* cosmetic */ }
}
function kjrArtSweep(root) {
  var slots = root.querySelectorAll('.kjr-art-loading');
  for (var i = 0; i < slots.length; i++) kjrArtCheck(slots[i]);
  return slots.length;
}
function kjrSlabMeta(item) {
  var r = typeof _resolveGrader === 'function'
    ? _resolveGrader(item.grader, item.grade, item.notes, item.name)
    : { grader: '', grade: '', pristine: false };
  var grader = r.grader || String(item.grader || '').trim().toUpperCase() || '?';
  var grade = r.grade || String(item.grade || '').trim() || '?';
  var key = r.grader === 'PSA' ? 'psa' : r.grader === 'CGC' ? 'cgc' : r.grader === 'BGS' ? 'bgs' : r.grader === 'TAG' ? 'tag' : 'other';
  // num is the grade alone ("10", "9.5", "?"), grade is what the tile and the inspector print (a pristine ten carries its star)
  return { grader: grader, grade: grade + (r.pristine ? ' ★' : ''), key: key, pristine: !!r.pristine, num: grade };
}

// ── Drawn slabs (v4.4): a clear acrylic case round a dark holder, a label printed from the row, and the card in its recess. TAG and PSA each have
// their own label (black with a white rule and a QR block, white with a red edge and a barcode), every other grader a neutral one. HTML and CSS
// only, no pictures. Every line of text comes from the row (name, grader, grade, cert) or from what the image map learned with the card's picture
// (set name, and the release year when TCGdex gave one). A line with no data is left out, nothing is made up. The drawing is decorative
// (aria-hidden), the tile and the inspector say the same in text.

// The word under the numeral, the grading companies' own names, shortened to fit a label: PSA 10 is GEM MT where the others say GEM MINT, a half
// grade takes the whole grade's word with a +, and a pristine ten (TAG, CGC, BGS) says PRISTINE. Beckett calls its 10 Pristine and its 9.5 Gem
// Mint, CGC calls its 9.5 Mint+ (checked against the companies' scales, 14/12/2026). '' for a grade with no word.
var KJR_GRADE_WORDS = {
  '10': 'GEM MINT', '9.5': 'MINT+', '9': 'MINT', '8.5': 'NM-MT+', '8': 'NM-MT', '7.5': 'NM+', '7': 'NM', '6.5': 'EX-MT+', '6': 'EX-MT',
  '5.5': 'EX+', '5': 'EX', '4.5': 'VG-EX+', '4': 'VG-EX', '3.5': 'VG+', '3': 'VG', '2.5': 'GOOD+', '2': 'GOOD', '1.5': 'FAIR', '1': 'POOR'
};
function kjrGradeWord(key, num, pristine) {
  if (pristine) return 'PRISTINE';
  if (key === 'psa' && num === '10') return 'GEM MT';
  if (key === 'bgs' && num === '10') return 'PRISTINE';
  if (key === 'bgs' && num === '9.5') return 'GEM MINT';
  return Object.prototype.hasOwnProperty.call(KJR_GRADE_WORDS, num) ? KJR_GRADE_WORDS[num] : '';
}
// A variant a PSA label prints under the card name, only when the row's name plainly says so: RH or Reverse Holo, 1st Edition, Shadowless, Alt Art,
// Full Art, Holo. The first match wins, so Reverse Holo is read before Holo. '' when the name says none of them.
var KJR_SLAB_VARIANTS = [
  [/(?:^|[^A-Za-z])RH(?![A-Za-z])|\brev(?:erse)?[\s-]?holo/i, 'REVERSE HOLO'],
  [/\b1st[\s-]?ed(?:ition)?\b/i, '1ST EDITION'],
  [/\bshadowless\b/i, 'SHADOWLESS'],
  [/\balt(?:ernate)?[\s-]?art\b/i, 'ALT ART'],
  [/\bfull[\s-]?art\b/i, 'FULL ART'],
  [/\bholo(?:foil)?\b/i, 'HOLO']
];
function kjrSlabVariant(name) {
  var n = String(name == null ? '' : name);
  for (var i = 0; i < KJR_SLAB_VARIANTS.length; i++) if (KJR_SLAB_VARIANTS[i][0].test(n)) return KJR_SLAB_VARIANTS[i][1];
  return '';
}
// The card name a label prints: the row's name with a grader and grade it carries ("PSA 10"), the words only a label prints (Pristine, Black Label,
// Gem Mint) and the slab's own grader code at either end taken out, then cut where the card number starts (_baseCardName, so "Umbreon VMAX
// 215/203" and "Zapdos 42 RH" print as "UMBREON VMAX" and "ZAPDOS"), capitals, at most 60 characters. '' when nothing is left.
function kjrSlabLabelName(name, graderCode) {
  var n = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  n = n.replace(/\b(?:PSA|CGC|TAG|ACE|BGS|SGC)\s*-?\s*\d{1,2}(?:\.5)?\b/gi, ' ').replace(/\b(?:PRISTINE|BLACK\s+LABEL|GEM\s+MINT|GEM\s+MT)\b/gi, ' ');
  if (/^[A-Z]{3}$/.test(graderCode || '')) n = n.replace(new RegExp('^\\s*' + graderCode + '\\b|\\b' + graderCode + '\\s*$', 'i'), ' ');
  n = n.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
  var base = typeof _baseCardName === 'function' ? _baseCardName(n) : n;
  base = String(base == null ? '' : base).replace(/^[\s,;:.\-–|\/&(]+|[\s,;:.\-–|\/&)]+$/g, '').replace(/\s+/g, ' ').trim();
  return base.toUpperCase().slice(0, 60).trim();
}
// What a slab label prints, as data: { key, grader, num, word, pristine, name, set, number, variant, cert }. st is the row's art state
// (kjrArtState), a 'hit' of which names the image-map entry that may know the card's set and year. The row's own set wins over the learned one, and a
// learned year is printed only beside the learned set or with no set on the row, so a year never sits beside a set it does not belong to.
// grader is '' when the row names none (a bare grade), the label then prints no grader line rather than a "?".
function kjrSlabLabelInfo(item, st, meta) {
  item = item || {};
  meta = meta || kjrSlabMeta(item);
  var raw = String(item.name == null ? '' : item.name);
  var no = typeof _tcgdexNumber === 'function' ? _tcgdexNumber(raw) : '';
  var learned = st && st.state === 'hit' && st.key ? kjrCardMetaByKey(st.key) : null;
  var rowSet = kjrCleanSetName(item.set);
  var set = rowSet || (learned ? learned.set : '');
  var year = learned && learned.year && (!rowSet || rowSet.toLowerCase() === learned.set.toLowerCase()) ? learned.year : '';
  var num = String(meta.num == null ? '?' : meta.num).slice(0, 5);
  return {
    key: meta.key,
    grader: meta.grader === '?' ? '' : meta.grader,
    num: num,
    word: kjrGradeWord(meta.key, num, meta.pristine),
    pristine: !!meta.pristine,
    name: kjrSlabLabelName(raw, meta.grader),
    set: [year, set.toUpperCase()].filter(Boolean).join(' '),
    number: no ? '#' + no : '',
    variant: kjrSlabVariant(raw),
    cert: String(item.certNo == null ? '' : item.certNo).replace(/\s+/g, ' ').trim().slice(0, 14)
  };
}
// Two decorative codes drawn from a cert number, the same cert always the same pattern. They encode nothing, they only make the label read as a TAG or a
// PSA one. kjrCertBits hashes the cert (FNV-1a) and steps the hash as a xorshift stream of n bits.
function kjrCertBits(cert, n) {
  var h = 2166136261;
  for (var i = 0; i < cert.length; i++) { h ^= cert.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  var x = h || 1, bits = [];
  for (var k = 0; k < n; k++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; bits.push((x >>> 11) & 1); }
  return bits;
}
// TAG's QR block: 15 by 15 modules, three finder squares, the middle left clear as a logo would be. One path of run-length rows, a few hundred characters.
function kjrQrSvg(cert) {
  var N = 15, bits = kjrCertBits(cert, N * N), d = '';
  [[0, 0], [10, 0], [0, 10]].forEach(function (p) {
    d += 'M' + p[0] + ' ' + p[1] + 'h5v5h-5zM' + (p[0] + 1) + ' ' + (p[1] + 1) + 'v3h3v-3zM' + (p[0] + 2) + ' ' + (p[1] + 2) + 'h1v1h-1z';
  });
  for (var y = 0; y < N; y++) {
    var run = 0;
    for (var x = 0; x <= N; x++) {
      var on = x < N && bits[y * N + x] === 1 && !(x < 6 && y < 6) && !(x > 8 && y < 6) && !(x < 6 && y > 8) && !(x > 5 && x < 9 && y > 5 && y < 9);
      if (on) run++;
      else if (run) { d += 'M' + (x - run) + ' ' + y + 'h' + run + 'v1h-' + run + 'z'; run = 0; }
    }
  }
  return '<svg class="kjr-sl-qrc" viewBox="0 0 15 15" aria-hidden="true" focusable="false" shape-rendering="crispEdges"><path fill-rule="evenodd" d="' + d + '"/></svg>';
}
// PSA's barcode: bars one or two units wide with gaps of one or two, stretched to the box it sits in.
function kjrBarcodeSvg(cert) {
  var bits = kjrCertBits(cert, 60), d = '', x = 0, i = 0;
  while (x < 46 && i < 58) {
    var w = bits[i] ? 2 : 1;
    d += 'M' + x + ' 0h' + w + 'v9h-' + w + 'z';
    x += w + (bits[i + 1] ? 2 : 1);
    i += 2;
  }
  return '<svg class="kjr-sl-bar" viewBox="0 0 ' + x + ' 9" preserveAspectRatio="none" aria-hidden="true" focusable="false" shape-rendering="crispEdges"><path d="' + d + '"/></svg>';
}
// The label itself. Every text goes through kjrEscape. Three drawings:
//   TAG   black, a thin white rule, the white TAG plate on the top edge. Lines: name, set (year first), #number. A QR block with the cert set
//         vertically (only when there is a cert), the grade numeral over its word on the right
//   PSA   white with a red edge. Lines: set (year first), name, variant. The #number, the word and the numeral on the right, then a row of
//         barcode, PSA plate and cert (barcode and cert only when there is a cert)
//   other neutral (CGC, BGS, SGC, ACE, a bare grade). Lines: the grader (when the row names one), name, the set or else the #number. Numeral and word right
function kjrSlabLabelHtml(info) {
  var E = kjrEscape;
  var open = '<span class="kjr-slab-label kjr-g-' + E(info.key) + '">';
  var line = function (t) { return t && typeof t === 'object' ? '<span class="' + t.cls + '">' + E(t.text) + '</span>' : '<span>' + E(t) + '</span>'; };
  var lines = function (arr) { return '<span class="kjr-sl-lines">' + arr.filter(Boolean).map(line).join('') + '</span>'; };
  var word = info.word ? '<span class="kjr-sl-word">' + E(info.word) + '</span>' : '';
  var num = '<span class="kjr-sl-num">' + E(info.num) + '</span>';
  var cert = info.cert ? '<span class="kjr-sl-cert">' + E(info.cert) + '</span>' : '';
  if (info.key === 'tag') {
    return open + '<span class="kjr-sl-mark">TAG</span>' + lines([info.name, info.set, info.number]) +
      (info.cert ? '<span class="kjr-sl-qr">' + kjrQrSvg(info.cert) + cert + '</span>' : '') +
      '<span class="kjr-sl-grade">' + num + word + '</span></span>';
  }
  if (info.key === 'psa') {
    return open + lines([info.set, info.name, info.variant]) +
      '<span class="kjr-sl-grade">' + (info.number ? '<span class="kjr-sl-no">' + E(info.number) + '</span>' : '') + word + num + '</span>' +
      '<span class="kjr-sl-foot">' + (info.cert ? kjrBarcodeSvg(info.cert) : '<span></span>') + '<span class="kjr-sl-mark">PSA</span>' + (cert || '<span></span>') + '</span></span>';
  }
  return open + lines([info.grader ? { cls: 'kjr-sl-gname', text: info.grader } : '', info.name, info.set || info.number]) +
    '<span class="kjr-sl-grade">' + num + word + '</span></span>';
}
// Drawn slab: the case (.kjr-slab, the clear ring), the holder inside it, the label and the card's recess below. size 'tile' is the full slab for
// the grid, the Overview and the inspector, size 'thumb' is the list thumbnail: the card with a mini label strip along its top edge in the grader's look
// (the stylesheet draws it). graderGradeBadge() is untouched, the table keeps its badge column.
function kjrSlabArtHtml(item, size) {
  var meta = kjrSlabMeta(item);
  var st = kjrArtState(item, 'slabs');
  if (size === 'thumb') return kjrArtSlot(st, 't', 'kjr-thumb kjr-thumb-slab kjr-g-' + meta.key);
  return '<span class="kjr-slab kjr-slab-' + meta.key + '" aria-hidden="true"><span class="kjr-slab-in">' +
    kjrSlabLabelHtml(kjrSlabLabelInfo(item, st, meta)) + kjrArtSlot(st, 'c', 'kjr-slab-art') + '</span></span>';
}
// A slab placeholder filled late has just learned its card's set with the picture (kjrRememberCardImage), so its label is drawn again from the row as it
// is now, by the same functions that drew it first. Only a placeholder that carries its row's id (data-slab) can be found again.
function kjrSlabLabelRefresh(slot) {
  try {
    var sid = slot.getAttribute('data-slab');
    var row = sid ? kjrSlabRow(sid) : null;
    var label = slot.previousElementSibling;
    if (!row || !label || !label.classList || !label.classList.contains('kjr-slab-label')) return;
    label.outerHTML = kjrSlabLabelHtml(kjrSlabLabelInfo(row, kjrArtState(row, 'slabs')));
  } catch (e) { /* cosmetic, the label keeps what it had */ }
}
function kjrThumbHtml(item, table) {
  if (table === 'slabs') return kjrSlabArtHtml(item, 'thumb');
  return kjrArtSlot(kjrArtState(item, table), 't', 'kjr-thumb');
}

// ── Draw a freshly learned image on every matching placeholder in place. settled is true when a lookup for these keys has just ended
// (kjrImgStart): a slot still waiting after that has no answer coming until it is asked again, so it stops shimmering and shows the
// whale, unless another lookup for its key is still queued or running.
function kjrApplyArt(keys, settled) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return 0;
  var slots = document.querySelectorAll('.kjr-art[data-need]');
  var drawn = 0;
  for (var i = 0; i < slots.length; i++) {
    var el = slots[i];
    if (keys && keys.indexOf(el.getAttribute('data-ik')) < 0) continue;
    var st = kjrSlotState(el);
    if (st.state === 'need') {
      if (settled && !_kjrImgQ.byKey[el.getAttribute('data-ik')]) kjrArtSet(el, 'none', 'fail');
      continue;
    }
    el.removeAttribute('data-need');
    if (st.state === 'hit') {
      var sz = el.getAttribute('data-sz');
      el.classList.remove('kjr-art-ph');
      el.insertAdjacentHTML('afterbegin', kjrImgTag(st.base, sz));
      kjrArtSet(el, _kjrImgSeen[kjrImgSrc(st.base, sz)] ? 'loaded' : 'loading');
      kjrArtCheck(el);
      if (el.getAttribute('data-slab')) kjrSlabLabelRefresh(el); // a slab's label may now know the set (v4.4)
      drawn++;
    } else {
      kjrArtSet(el, 'none', st.why, st.langTag); // an answered miss, or a picture that failed
    }
  }
  return drawn;
}
// One delegated capture-phase listener: an image that fails to load drops back to the placeholder, now the whale.
// The failed URL is remembered for this session only, so a flaky moment never costs a week.
// The picture asks for CORS so sw.js can cache it. If a CORS request is ever refused (TCGdex dropping its header) it is tried once
// more as a plain picture, which keeps the art working, only uncached. Offline there is nothing to retry.
function kjrImgOnError(e) {
  var img = e && e.target;
  if (!img || img.tagName !== 'IMG' || !img.classList || !img.classList.contains('kjr-card-img')) return;
  if (kjrOnline() && !img._kjrPlain && typeof img.hasAttribute === 'function' && img.hasAttribute('crossorigin')) {
    img._kjrPlain = true;
    img.removeAttribute('crossorigin');
    img.setAttribute('src', img.getAttribute('src') || '');
    return;
  }
  if (kjrOnline()) _kjrImgBroken[img.getAttribute('src') || ''] = true;
  var slot = img.parentNode;
  img.remove();
  if (slot && slot.classList) slot.classList.add('kjr-art-ph');
  kjrArtSet(slot, 'none', 'fail');
}
// And one for the picture that arrives: the slot leaves the loading look (the picture fades in, see styles.css) and the URL is
// remembered, so a redraw of the same picture is drawn without the shimmer.
function kjrImgOnLoad(e) {
  var img = e && e.target;
  if (!img || img.tagName !== 'IMG' || !img.classList || !img.classList.contains('kjr-card-img')) return;
  kjrImgSeenAdd(img.getAttribute('src') || '');
  kjrArtSet(img.parentNode, 'loaded');
}
document.addEventListener('error', kjrImgOnError, true);
document.addEventListener('load', kjrImgOnLoad, true);
window.addEventListener('storage', function (e) {
  if (e && e.key === KJR_IMG_KEY) {
    if (_kjrImgDirty && _kjrImgMem) kjrImgMapMerge(e.newValue); else _kjrImgMem = null;
  }
  if (e && e.key === KJR_SLAB_LINK_KEY) _kjrSlabMem = null;
});
// Whatever the debounce still holds is written the moment the page can go away. A tab that comes back lets the background lane go on (it
// stood down while the tab was hidden, kjrArtHeld): a backfill that has begun looks the rows over again, and the queue is pumped either way.
function kjrImgOnVisibility() {
  if (typeof document === 'undefined') return;
  if (document.visibilityState === 'hidden') { kjrImgMapFlush(); return; }
  try { if (_kjrArtBf.started) kjrArtBackfill(); kjrImgPump(); } catch (e) { /* cosmetic, the lookups are only art */ }
}
window.addEventListener('pagehide', function () { kjrImgMapFlush(); });
document.addEventListener('visibilitychange', kjrImgOnVisibility);
window.addEventListener('online', function () { kjrImgPump(); });

// ── Lazy lookups, the viewport lane. A row on screen is looked up first, at most KJR_IMG_CONCURRENCY at once and KJR_IMG_GAP_MS apart.
// No IntersectionObserver (the test sandbox) means no lookups from here. Every other row is the background lane's (kjrArtBackfill, v4.4).
function kjrImgJobFromEl(el) {
  return {
    key: el.getAttribute('data-ik') || '', tcg: el.getAttribute('data-tcg') || '',
    slab: el.getAttribute('data-slab') || '', single: el.getAttribute('data-single') || '', lang: el.getAttribute('data-lg') || 'en'
  };
}
function kjrImgOnIntersect(entries) {
  for (var i = 0; i < entries.length; i++) {
    var el = entries[i].target;
    el._kjrVis = !!entries[i].isIntersecting;
    if (el._kjrVis && el.hasAttribute('data-need')) kjrQueueCardImage(kjrImgJobFromEl(el), el);
  }
}
// Native lazy loading decides for itself how far ahead of the viewport a picture starts (a few screens in Chrome, about 100px in Safari
// as far as the one source found says), so on a phone a fast scroll through a list can outrun the pictures. Each lazy picture's slot is
// watched with a KJR_IMG_AHEAD margin and, once inside it, told to load now. A slot in the hidden table (the phone draws Holdings rows
// instead) never intersects, so it is never fetched. No IntersectionObserver means the browser's own lazy loading, as before.
function kjrImgOnAhead(entries, io) {
  for (var i = 0; i < entries.length; i++) {
    if (!entries[i].isIntersecting) continue;
    var slot = entries[i].target;
    try { if (io && typeof io.unobserve === 'function') io.unobserve(slot); } catch (e) { /* observer already gone */ }
    var img = typeof slot.querySelector === 'function' ? slot.querySelector('img.kjr-card-img[loading="lazy"]') : null;
    if (img) img.setAttribute('loading', 'eager');
  }
}
function kjrImgWatchAhead(root, table) {
  if (typeof IntersectionObserver !== 'function') return 0;
  var io = _kjrImgAheadIO[table];
  if (io) { try { io.disconnect(); } catch (e) { /* observer already gone */ } }
  var imgs = root.querySelectorAll('.kjr-art > img.kjr-card-img[loading="lazy"]');
  if (!imgs.length) return 0;
  if (!io) io = _kjrImgAheadIO[table] = new IntersectionObserver(kjrImgOnAhead, { rootMargin: KJR_IMG_AHEAD });
  for (var i = 0; i < imgs.length; i++) io.observe(imgs[i].parentNode);
  return imgs.length;
}
function kjrObserveCardImages(root, table) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  // The last step of every render: pictures the browser already holds show at once, lazy ones near the viewport are woken. Cosmetic,
  // never allowed to break the render that called this.
  try { kjrArtSweep(root); kjrImgWatchAhead(root, table); } catch (e) { /* cosmetic */ }
  if (typeof IntersectionObserver !== 'function') return 0;
  var io = _kjrImgIO[table];
  if (io) { try { io.disconnect(); } catch (e) { /* observer already gone */ } }
  var slots = root.querySelectorAll('.kjr-art[data-need]');
  if (!slots.length) return 0;
  if (!io) io = _kjrImgIO[table] = new IntersectionObserver(kjrImgOnIntersect, { rootMargin: '240px 0px' });
  for (var i = 0; i < slots.length; i++) io.observe(slots[i]);
  return slots.length;
}
// Is the answer already on file (another tab, the price lane, an identical card)?
function kjrJobSettled(job) {
  if (job.tcg) return !!(kjrCardImageBase(job.tcg, job.lang) || kjrCardImageMissed(job.tcg, job.lang));
  if (job.single) {
    // A single with no id: settled once the row needs no lookup (it has an id and a known image, a fresh miss, nothing to
    // resolve), or is gone. An id with no image yet is still a job, it fetches that card's image.
    var srow = kjrSingleRow(job.single);
    return !srow || kjrArtState(srow, 'singles').state !== 'need';
  }
  // A slab job asks the row as it is now (kjrArtState): settled once it needs no lookup, its own id or a link whose signature
  // matches has an answer on file, a fresh miss, nothing to resolve, or the row is gone. A link made for an older name, language
  // or set never counts, so it can neither be drawn nor stop the lookup again.
  var row = kjrSlabRow(job.slab);
  return !row || kjrArtState(row, 'slabs').state !== 'need';
}
// The slot's look follows what the queue does with it: shimmering while a lookup is queued or running for it, the whale when none is
// coming (cooling down after a failure, or offline: the job still waits and the slot shimmers again when it starts). Only a slot that
// is still a placeholder a lookup could fill takes a look from the queue, one that has been drawn since is never touched.
function kjrArtQueued(el, state, why) {
  if (!el || typeof el.hasAttribute !== 'function' || !el.hasAttribute('data-need')) return;
  kjrArtSet(el, state, why);
}
// opts (v4.4, the backfill's): bg queues a job no row asked for (it runs on the background lane, see kjrImgPick), front puts it ahead of
// the background jobs already waiting, defer leaves the pump to the caller (one pump after a whole pass, not one per row). A job queued
// from the viewport (an element) is a viewport job whatever opts says.
function kjrQueueCardImage(job, el, opts) {
  if (!job || !job.key) return false;
  var q = _kjrImgQ;
  var bg = !!(opts && opts.bg) && !el, front = !!(opts && opts.front);
  var queued = q.byKey[job.key];
  if (queued) {
    if (el && queued.els.indexOf(el) < 0) queued.els.push(el);
    if (bg && !queued.bg) { queued.bg = true; queued.viewport = false; } // a viewport job the backfill wants as well: it now runs even if its row scrolls away
    if (front && queued.bg) { var at = q.jobs.indexOf(queued); if (at > 0) { q.jobs.splice(at, 1); q.jobs.unshift(queued); } } // still waiting: to the head
    kjrArtQueued(el, kjrOnline() ? 'loading' : 'none');
    // a row coming on screen turns a waiting background job into one somebody is looking at, so the queue is looked at again
    if (!(opts && opts.defer)) kjrImgPump();
    return false;
  }
  var cool = _kjrImgCool[job.key];
  if (cool && cool > Date.now()) { kjrArtQueued(el, 'none', 'fail'); return false; }
  if (kjrJobSettled(job)) { kjrApplyArt([job.key]); return false; }
  job.els = el ? [el] : [];
  job.viewport = !!el; // a lookup that came from the viewport is dropped if its row scrolls away first
  job.bg = bg;         // a lookup nobody is looking at: the background lane, never dropped for being off screen
  q.byKey[job.key] = job;
  if (front) q.jobs.unshift(job); else q.jobs.push(job);
  kjrArtQueued(el, kjrOnline() ? 'loading' : 'none');
  if (!(opts && opts.defer)) kjrImgPump();
  return true;
}
function kjrImgJobVisible(job) {
  if (!job.els || !job.els.length) return true;
  for (var i = 0; i < job.els.length; i++) {
    var el = job.els[i];
    if (el && el._kjrVis !== false && el.isConnected !== false) return true;
  }
  return false;
}
// A job somebody is waiting on: every job the viewport queued, and every job queued with no flag at all (the only kind there was before
// v4.4). A background job (the backfill's, job.bg) is hot only while a row on screen has attached itself to it, then it goes first.
function kjrImgJobHot(job) {
  if (!job.bg) return true;
  var els = job.els || [];
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    if (el && el._kjrVis !== false && el.isConnected !== false) return true;
  }
  return false;
}
// Is something else writing rows, or is nobody looking? Only the background lane stands down for it (a job somebody is looking at never
// waits on it): a price pass, a bulk refresh or its question, a hand lookup or a card refresh in flight (the price lane writes the same
// rows, ids and prices both, and a lookup bills into the queue it holds), a hidden tab, and a first sync pull that has not landed yet (an
// id written before the cloud merge would win it as a dirty row and meet a version conflict at the flush). Once a pull has landed the
// lane no longer waits on the flag, a later pull that fails or is forced only resets it for a moment and would stall the lane for the
// session. Each flag is read with typeof, one that is not there holds nothing back.
function kjrArtHeld() {
  try {
    if (typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden')) return true;
    if (typeof _syncPullLoaded !== 'undefined') {
      if (_syncPullLoaded === true) _kjrArtBf.pulled = true;
      else if (!_kjrArtBf.pulled) return true;
    }
    if (typeof _bulkRefreshRunning !== 'undefined' && _bulkRefreshRunning) return true;
    if (typeof _queueRunning !== 'undefined' && _queueRunning) return true;
    if (typeof _kjrLookupsOpen !== 'undefined' && _kjrLookupsOpen > 0) return true;
    if (typeof _kjrBulkAsking !== 'undefined' && _kjrBulkAsking) return true;
  } catch (e) { /* a flag that cannot be read holds nothing back */ }
  return false;
}
// What goes next, and when: { i, bg, wait } (an index into q.jobs, whether it is a background job, ms to wait), or null when nothing can
// start now (a lookup that ends, an 'online' event or the backfill's retry pumps again). The first hot job goes first, with the
// viewport's own 6 at once and KJR_IMG_GAP_MS apart. Background jobs only go while no hot job waits, with their own KJR_IMG_BG_CONCURRENCY
// places, KJR_IMG_BG_GAP_MS after any start, and not while the lane is held (kjrArtHeld). The 3-failures pause stops both.
function kjrImgPick(q, now) {
  var hot = -1, cold = -1;
  for (var i = 0; i < q.jobs.length && hot < 0; i++) {
    if (kjrImgJobHot(q.jobs[i])) hot = i; else if (cold < 0) cold = i;
  }
  if (hot >= 0) {
    if (q.active - q.activeBg >= KJR_IMG_CONCURRENCY) return null; // every place is taken, a lookup that ends pumps again
    return { i: hot, bg: false, wait: Math.max(q.pauseUntil - now, q.lastStart + KJR_IMG_GAP_MS - now) };
  }
  if (cold >= 0 && q.activeBg < KJR_IMG_BG_CONCURRENCY) {
    if (kjrArtHeld()) { kjrArtBackfillLater(); return null; }
    return { i: cold, bg: true, wait: Math.max(q.pauseUntil - now, q.lastStart + KJR_IMG_BG_GAP_MS - now) };
  }
  return null;
}
function kjrImgPump() {
  var q = _kjrImgQ;
  while (q.jobs.length) {
    if (!kjrOnline()) return; // the 'online' event pumps again
    var now = Date.now();
    var pick = kjrImgPick(q, now);
    if (!pick) return;
    if (pick.wait > 0) {
      // One timer for the whole queue. A job that can go sooner than the timer already set (a viewport job arriving while the lane waits
      // out a background job's longer gap) moves it earlier, never later.
      var at = now + pick.wait;
      if (q.timer && q.timerAt <= at) return;
      if (q.timer) clearTimeout(q.timer);
      q.timerAt = at;
      q.timer = setTimeout(function () { q.timer = 0; kjrImgPump(); }, pick.wait);
      return;
    }
    var job = q.jobs.splice(pick.i, 1)[0];
    if (job.viewport && !kjrImgJobVisible(job)) { delete q.byKey[job.key]; continue; }
    kjrImgStart(job, pick.bg);
  }
}
function kjrImgStart(job, bg) {
  var q = _kjrImgQ;
  var keys = [job.key];
  q.active++;
  if (bg) q.activeBg++;
  q.lastStart = Date.now();
  (job.els || []).forEach(function (el) { kjrArtQueued(el, 'loading'); }); // a slot that showed the whale while offline shimmers again now that it is asked
  kjrImgRun(job, keys).catch(function () { /* kjrImgRun handles its own failures */ }).then(function () {
    q.active--;
    if (bg) q.activeBg--;
    delete q.byKey[job.key];
    try { kjrApplyArt(keys, true); } catch (e) { /* drawing is cosmetic */ }
    kjrImgPump();
    if (bg) kjrArtBackfillIdle();
  });
}
function kjrImgCoolDown(key) {
  var q = _kjrImgQ;
  _kjrImgCool[key] = Date.now() + KJR_IMG_COOL_MS;
  q.fails++;
  if (q.fails >= 3) { q.pauseUntil = Date.now() + KJR_IMG_PAUSE_MS; q.fails = 0; }
}
// A lookup that could not be answered (offline, a failed request, the species map or the set list would not load, an edit dialog
// open on the row) is not a "no match": it waits a minute and is asked again, never recorded as a 7-day miss. Only a failed card
// request counts toward pausing the whole queue, the Worker's species map and a missing set list (/resolve's why 'map' and 'sets') do not.
function kjrImgUnanswered(job, report) {
  if (report && (report.why === 'map' || report.why === 'sets' || report.why === 'busy')) _kjrImgCool[job.key] = Date.now() + KJR_IMG_COOL_MS;
  else kjrImgCoolDown(job.key);
}
// Is the edit dialog open on this very row? A background write would change the row under it, and the save would then be refused
// as stale (the dialog compares the whole row), so the id waits until the dialog is closed.
function kjrSingleEditOpen(id) {
  try {
    var dlg = document.getElementById('modal-single'), idEl = document.getElementById('ms-id');
    return !!(dlg && dlg.open && idEl && String(idEl.value) === String(id));
  } catch (e) { return false; }
}
async function kjrImgRun(job, keys) {
  var q = _kjrImgQ;
  var lang = job.lang || 'en';
  var id = job.tcg || '';
  try {
    if (!id && job.single) {
      // A single with no id, Japanese (v3.80) or English (v4.4): find its card. resolveTcgdexId WRITES tcgdexId onto the object it is
      // given, so it gets a shallow copy, and the row is only touched once the answer is in and still fits the row as it is NOW.
      var srow = kjrSingleRow(job.single);
      if (!srow) return; // deleted meanwhile
      lang = _kjrTcgdexLang(srow.language);
      var typed = _kjrTypedId(srow);
      if (typed) {
        // It carries an id now (typed in the edit modal after this placeholder was drawn): that wins, fetch that card's image.
        var typedKey = kjrCardImageKey(typed, lang);
        if (!typedKey) return;
        id = typed;
        keys.push(typedKey);
      } else {
        // A background job can wait minutes for its turn, so the row is asked again as it is now: it may have become a custom card, a
        // Dealer Desk row, a lot, a language this lookup does not cover, or have a fresh miss. Then there is nothing to look up.
        if (kjrArtState(srow, 'singles').state !== 'need') return;
        var ssig = kjrSlabSig(srow);
        var copy = Object.assign({}, srow);
        var report = {};
        id = await resolveTcgdexId(copy, { set: srow.set, art: true, report: report });
        var live = kjrSingleRow(job.single);
        if (!live) return; // deleted while the lookup ran
        var theirs = _kjrTypedId(live);
        if (theirs) {
          // an id arrived while we looked (typed in the edit modal): it wins, ours is dropped
          lang = _kjrTcgdexLang(live.language);
          var theirKey = kjrCardImageKey(theirs, lang);
          if (!theirKey) return;
          id = theirs;
          keys.push(theirKey);
        } else if (kjrSlabSig(live) !== ssig) {
          return; // the name, language or set changed meanwhile: this answer is for an older row, the next render asks again
        } else if (kjrArtState(live, 'singles').state !== 'need') {
          return; // it stopped being a row to look up while we asked (a custom card, a Dealer Desk row, a lot, another language): nothing is written, not even a miss
        } else if (!id) {
          // resolveTcgdexId swallows its own errors, report.transient says "could not tell", and so does being offline
          if (report.transient || !kjrOnline()) kjrImgUnanswered(job, report);
          else { kjrSingleMissSet(live); q.fails = 0; }
          return;
        } else {
          var ownKey = kjrCardImageKey(id, lang);
          if (!ownKey) { kjrSingleMissSet(live); q.fails = 0; return; } // an id the image cache cannot hold: nothing to draw
          if (kjrSingleDealerOwned(live)) return; // it became a Dealer Desk row while we looked: not ours to write, it stays a placeholder
          if (kjrSingleEditOpen(live.id)) { kjrImgUnanswered(job, { why: 'busy' }); return; } // written once the dialog is closed
          kjrAdoptSingleId(live, id, copy._tcgdexResolvedName);
          keys.push(ownKey);
        }
      }
    } else if (!id) {
      // A slab: find the card first. resolveTcgdexId WRITES tcgdexId onto the object it is given,
      // so it gets a shallow copy and the slab row is never touched, never marked dirty.
      var slab = kjrSlabRow(job.slab);
      if (!slab) return; // deleted meanwhile
      // The row's own language (v3.80), English or Japanese, so a Japanese slab is searched and fetched on /ja/.
      lang = _kjrTcgdexLang(slab.language);
      var own = _kjrTypedId(slab);
      if (own) {
        // It carries an id of its own now (typed after this placeholder was drawn), and that always wins:
        // fetch that card's image, link nothing.
        var slabOwnKey = kjrCardImageKey(own, lang);
        if (!slabOwnKey) return;
        id = own;
        keys.push(slabOwnKey);
      } else {
        var sig = kjrSlabSig(slab);
        id = kjrSlabLinkBySig(sig);
        if (!id) {
          // Its set goes along as a second never-guess signal: it picks between printings the name cannot tell
          // apart and rules out a printing from another set (resolveTcgdexId opts.set, the Worker's /resolve).
          var slabReport = {};
          id = await resolveTcgdexId(Object.assign({}, slab), { set: slab.set, art: true, report: slabReport });
          if (!id) {
            // resolveTcgdexId swallows its own network errors, so offline (or the report it fills in) is how we tell
            if (kjrOnline() && !slabReport.transient) { kjrSlabLinkSet(slab.id, sig, null); q.fails = 0; } else { kjrImgUnanswered(job, slabReport); }
            return;
          }
        }
        kjrSlabLinkSet(slab.id, sig, id);
        keys.push(kjrCardImageKey(id, lang));
      }
    }
    if (kjrCardImageBase(id, lang) || kjrCardImageMissed(id, lang)) return; // learned while queued
    var api = typeof TCGDEX_BASE === 'string' ? TCGDEX_BASE : 'https://api.tcgdex.net/v2';
    var res = await fetch(api + '/' + lang + '/cards/' + encodeURIComponent(id));
    if (res.status === 404) { kjrRememberCardImageMiss(id, lang); q.fails = 0; return; }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var data = await res.json();
    q.fails = 0;
    if (data && kjrRememberCardImage(id, data.image, lang, data)) return; // the card goes along, so its set name is kept with the picture (v4.4)
    kjrRememberCardImageMiss(id, lang); // the card exists but has no usable image
  } catch (e) {
    kjrImgCoolDown(job.key);
  }
}

// ── The background backfill (v4.4). Before it, a lookup only started once its row scrolled into view, so a collection of some 800 singles
// and 160 slabs filled in as fast as somebody scrolled. kjrArtBackfill walks both tables and queues every row that still needs a lookup with
// no element, so a job is never dropped for being off screen. It starts about 12 seconds after load (kjrStartOwnerApp), stands down by
// itself while something else is writing rows (kjrArtHeld) and looks again later, and stops once no row needs a lookup. Ids and misses are
// written exactly as the viewport's lookups write them. A local preview and the Dealer Desk fixture never run it, its lookups write ids onto rows.
function kjrArtBackfillOff() {
  try {
    if (typeof isLocalhostPreview === 'function' && isLocalhostPreview()) return true;
    if (typeof _kjrDealerPreviewOnly === 'function' && _kjrDealerPreviewOnly()) return true;
  } catch (e) { /* not a preview */ }
  return false;
}
// The queue job for a row's state, the shape kjrImgJobFromEl reads off a placeholder: key, tcg, slab, single, lang.
function kjrArtJob(st) {
  return { key: st.key, tcg: st.tcg || '', slab: st.slab || '', single: st.single || '', lang: st.lang || 'en' };
}
// Every row of Singles and Slabs whose state is 'need', the Available ones first: [{ table, row, st }].
function kjrArtNeedRows() {
  var now = [], later = [];
  ['singles', 'slabs'].forEach(function (table) {
    var rows = (typeof DB !== 'undefined' && DB && Array.isArray(DB[table])) ? DB[table] : [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || row.id == null) continue;
      var st = kjrArtState(row, table);
      if (st.state !== 'need') continue;
      (String(row.status || 'Available') === 'Sold' ? later : now).push({ table: table, row: row, st: st });
    }
  });
  return now.concat(later);
}
// Look again in a moment, with one timer. The first wait is KJR_ART_RETRY_MS and it doubles each time the backfill stands down in a row, up
// to KJR_ART_RETRY_MAX_MS. ms asks for a wait of its own (kjrArtBackfillIdle). A backfill that has begun goes over the rows again, one that
// has not (the timer is for rows a save added) only pumps the queue.
function kjrArtBackfillLater(ms) {
  var st = _kjrArtBf;
  if (st.timer) return;
  var wait = ms > 0 ? ms : Math.min(KJR_ART_RETRY_MAX_MS, KJR_ART_RETRY_MS * Math.pow(2, Math.min(st.tries, 6)));
  if (!(ms > 0)) st.tries++;
  st.timer = setTimeout(function () { st.timer = 0; if (st.started) kjrArtBackfill(); else kjrImgPump(); }, wait);
}
// One pass: returns how many lookups it queued. Calling it again queues nothing twice (the queue keeps one job per key), and a pass over
// rows that need nothing queues nothing and sets no timer, which is how it stops. Never throws.
function kjrArtBackfill() {
  var st = _kjrArtBf;
  try {
    if (kjrArtBackfillOff()) return 0;
    st.started = true;
    var need = kjrArtNeedRows();
    // held: stand down and keep the one timer that is already waiting (asking again must not stretch its wait), else set it
    if (need.length && kjrArtHeld()) { kjrArtBackfillLater(); return 0; }
    if (st.timer) { clearTimeout(st.timer); st.timer = 0; } // this look is the one the timer was waiting for
    st.tries = 0;
    if (!need.length) return 0; // nothing needs a lookup: it stops here
    var n = 0;
    for (var i = 0; i < need.length; i++) {
      if (kjrQueueCardImage(kjrArtJob(need[i].st), null, { bg: true, defer: true })) n++;
    }
    kjrImgPump();
    return n;
  } catch (e) { return 0; }
}
// Just these rows of a table ('singles' or 'slabs'), the ones a save, a Smart Add, an import or an eBay completion has added or changed. They
// go ahead of the backlog, in the order given, and only if they still need a lookup. Never throws: it runs after a save, and art is cosmetic.
function kjrArtBackfillRows(table, ids) {
  try {
    if (table !== 'singles' && table !== 'slabs') return 0;
    if (kjrArtBackfillOff()) return 0;
    var list = Array.isArray(ids) ? ids : (ids == null ? [] : [ids]);
    if (!list.length) return 0;
    var byId = Object.create(null);
    ((typeof DB !== 'undefined' && DB && Array.isArray(DB[table])) ? DB[table] : []).forEach(function (r) { if (r && r.id != null) byId[String(r.id)] = r; });
    var n = 0;
    for (var i = list.length - 1; i >= 0; i--) { // each goes to the head, so the last id is queued first and the first id ends up at the front
      var row = byId[String(list[i])];
      if (!row) continue;
      var st = kjrArtState(row, table);
      if (st.state !== 'need') continue;
      if (kjrQueueCardImage(kjrArtJob(st), null, { bg: true, front: true, defer: true })) n++;
    }
    kjrImgPump();
    return n;
  } catch (e) { return 0; }
}
// The background jobs have all finished. Rows a failed lookup left behind (its minute of cool-down is still running) get one more pass
// once the minute is up, at most KJR_ART_PASSES times a session, so a bad minute on the network does not leave art missing until the next load.
// Nothing is scheduled when no row needs a lookup, which is the normal end.
function kjrArtBackfillIdle() {
  try {
    var st = _kjrArtBf, q = _kjrImgQ;
    if (!st.started || st.timer || st.passes >= KJR_ART_PASSES || q.activeBg > 0) return;
    for (var i = 0; i < q.jobs.length; i++) { if (q.jobs[i].bg) return; } // more background work is still waiting
    if (kjrArtBackfillOff() || !kjrArtNeedRows().length) return;
    st.passes++;
    kjrArtBackfillLater(KJR_IMG_COOL_MS + 1000);
  } catch (e) { /* a retry that is not scheduled costs only art */ }
}

// ── Tiles. A tile is one <button>, the grid container has ONE delegated click listener.
function kjrTileMoney(n) {
  var v = Number(n);
  if (!isFinite(v) || v <= 0) return '';
  var whole = Math.round(v);
  return whole < 1 ? '<S$1' : 'S$' + whole.toLocaleString('en-SG');
}
// Gain or loss against cost as a percentage ALONE, with an arrow AND a sign so colour is never the only signal. One decimal below 100%, a
// whole number from 100%. { cls, text }, null when there is no market price or no cost. kjrTilePct builds on it, and the Overview's
// Best and worst rows use it as it is (they carry the S$ totals themselves).
function kjrGainPct(market, cost) {
  if (!(market > 0) || !(cost > 0) || !isFinite(market) || !isFinite(cost)) return null;
  var p = (market - cost) / cost * 100;
  var a = Math.abs(p);
  var txt = a.toFixed(a >= 100 ? 0 : 1);
  if (Number(txt) === 0) return { cls: '', text: '0%' };
  return p > 0 ? { cls: 'pos', text: '▲ +' + txt + '%' } : { cls: 'neg', text: '▼ -' + txt + '%' };
}
// The gain label the tile, the phone Holdings row and the card inspector's gain line share. The S$ gain always shows, in whole dollars like
// every other S$ here, and the percentage only when the cost is S$10 or more: on a card bought for S$2 a "+32150%" says less than
// "+S$643". { cls, text }, null when there is no market price or no cost. The text is plain text, not HTML ("<S$1" is possible), so
// whoever draws it escapes it.
//   ▲ +S$643           cost under S$10        ▼ -S$4            a loss, cost under S$10
//   ▲ +S$12 · +25.0%   cost S$10 or more      S$0 or 0%         flat (the percentage rounds to 0.0), cost under or from S$10
function kjrTilePct(market, cost) {
  var g = kjrGainPct(market, cost);
  if (!g) return null;
  var showPct = cost >= 10;
  if (!g.cls) return { cls: '', text: showPct ? '0%' : 'S$0' };
  return { cls: g.cls, text: (g.cls === 'pos' ? '▲ +' : '▼ -') + kjrTileMoney(Math.abs(market - cost)) + (showPct ? ' · ' + g.text.replace(/^[▲▼]\s*/, '') : '') };
}
// The gain label as words for an aria-label: no arrow, no signs, the dot a comma, "<S$1" as "under S$1". '' for a flat card.
function kjrTilePctSpoken(pct) {
  if (!pct || !pct.cls) return '';
  return (pct.cls === 'pos' ? 'up ' : 'down ') + String(pct.text).replace(/^[▲▼]\s*/, '').replace(/[+-](?=S\$|<S\$|\d)/g, '')
    .replace(/\s·\s/g, ', ').replace(/<S\$1/, function () { return 'under S$1'; });
}
// How long ago a price was checked, in words, from whole UTC days (kjrCheckedDays): today, yesterday, N days ago, then N weeks ago
// from 14 days and N months ago from 60 (days / 7 and days / 30, rounded down). '' when the days are not a number.
function kjrAgeWords(days) {
  var d = Math.floor(Number(days));
  if (!isFinite(d)) return '';
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 14) return d + ' days ago';
  if (d < 60) return Math.floor(d / 7) + ' weeks ago';
  return Math.floor(d / 30) + ' months ago';
}
// The tile's age line, "Checked 5 days ago". The newest check is kjrPriceCheckedTs, the one freshness reader the Overview, the list dots
// and the inspector share, and the days are kjrCheckedDays, so no surface names a different day. '' when no check date can be read.
function kjrTileAgeText(item, now) {
  var ts = typeof kjrPriceCheckedTs === 'function' ? kjrPriceCheckedTs(item) : 0;
  if (!(ts > 0)) return '';
  return 'Checked ' + kjrAgeWords(kjrCheckedDays(ts, now));
}
// Was this price typed in by hand rather than looked up? The tile says "Manual price" only when so, whatever the card's language (a
// Japanese card a lane priced is not manual, an English card someone typed a price onto is). True for a custom card (priced by hand on
// purpose), and for a real market price (above 0) that has no history entry, whose latest entry says source "manual" (any case), or
// whose latest entry's price is not the stored one (more than S$1.01 apart: the edit form saves a typed price with no history entry,
// see kjrIsStaleEstimate). False otherwise, a blank or zero price included: nothing is priced, so nothing is manual. An entry with no
// readable price can not be compared and is taken as the writer, as kjrIsStaleEstimate does.
function kjrPriceIsManual(item) {
  if (!item || typeof item !== 'object') return false;
  if (kjrIsCustomCard(item)) return true;
  var mp = parseFloat(item.marketPrice);
  if (!(mp > 0)) return false;
  var hist = Array.isArray(item.priceHistory) ? item.priceHistory : [];
  var last = hist.length ? hist[hist.length - 1] : null;
  if (!last || typeof last !== 'object') return true;
  if (String(last.source == null ? '' : last.source).trim().toLowerCase() === 'manual') return true;
  var lp = parseFloat(last.price);
  return isFinite(lp) && Math.abs(mp - lp) > 1.01;
}
// opts (optional): count replaces the quantity on the x badge ONLY (the Overview's grouped holdings, kjrOverviewTop), now is the clock the
// age line reads. Every other caller passes three arguments and gets the row's own quantity and the real clock.
function kjrTileHtml(item, table, isSold, opts) {
  var isSlab = table === 'slabs';
  var name = String(item.name || '-');
  var qty = isSlab ? 1 : (parseInt(item.qty, 10) || 1);
  var badge = opts && opts.count > 0 ? Math.floor(opts.count) : qty;
  var lang = String(item.language || 'EN').trim().toUpperCase() || 'EN'; // blank has always meant EN in this app
  var mi = effectiveMarketInfo(item);
  var cost = parseFloat(item.costPrice) || 0;
  var price = mi.value > 0 ? (mi.isEstimate ? '~' : '') + kjrTileMoney(mi.value) : '-';
  var pct = mi.isEstimate ? null : kjrTilePct(mi.value, cost); // an estimate from cost has no gain to show
  var askN = parseFloat(item.listPrice);
  var ask = askN > 0 ? kjrTileMoney(askN) + (qty > 1 ? ' each' : '') : '';
  var manual = !mi.isEstimate && kjrPriceIsManual(item); // typed in, not looked up, whatever the language or table
  // A looked-up price says how old it is where a typed one says "Manual price". An estimate from cost has neither.
  var age = !manual && !mi.isEstimate && mi.value > 0 ? kjrTileAgeText(item, opts && opts.now) : '';
  // One short line each, so a narrow tile never has to cut "Manual price" and the asking price into one clipped line.
  // With nothing to say the line stays as an empty row so tiles in a grid row keep their rhythm.
  var notes = [manual ? 'Manual price' : age, ask ? 'Asking ' + ask : ''].filter(Boolean);
  if (!notes.length) notes.push('');
  var sub, meta = null;
  if (isSlab) {
    meta = kjrSlabMeta(item);
    sub = meta.grader + ' ' + meta.grade + (item.certNo ? ' · ' + item.certNo : '');
  } else {
    sub = [item.set, item.type === 'sealed' ? 'Sealed' : ''].filter(Boolean).join(' · ');
  }
  var art = isSlab ? kjrSlabArtHtml(item, 'tile') : kjrArtSlot(kjrArtState(item, table), 'c', 'kjr-tile-art');
  // The accessible name is the card name. A slab adds its grade (the drawn label is decorative) and a sold
  // tile says so, because the Sold tag and the dimmed art are only visual.
  var spoken = name + (isSlab ? ', ' + meta.grader + ' ' + meta.grade.replace(' \u2605', ' pristine') : '') + (isSold ? ', sold' : '');
  return '<button type="button" class="kjr-tile' + (isSold ? ' is-sold' : '') + '" data-id="' + kjrEscape(item.id) + '" aria-label="' + kjrEscape(spoken) + '">' +
    '<span class="kjr-tile-stage">' + art +
      (badge > 1 ? '<span class="kjr-tile-qty">×' + badge + '</span>' : '') +
      '<span class="kjr-tile-lang">' + kjrEscape(lang) + '</span>' +
      (isSold ? '<span class="kjr-tile-soldtag">Sold</span>' : '') +
    '</span>' +
    '<span class="kjr-tile-body">' +
      '<span class="kjr-tile-name" title="' + kjrEscape(name) + '">' + kjrEscape(name) + '</span>' +
      '<span class="kjr-tile-set">' + kjrEscape(sub) + '</span>' +
      '<span class="kjr-tile-val"><span class="kjr-tile-price">' + kjrEscape(price) + '</span>' +
        (pct ? '<span class="kjr-tile-pct ' + pct.cls + '">' + kjrEscape(pct.text) + '</span>' : '') + '</span>' +
      notes.map(function (n) { return '<span class="kjr-tile-note">' + kjrEscape(n) + '</span>'; }).join('') +
    '</span></button>';
}
// Same two messages as kjrInvEmptyRow, as a block instead of a table row.
function kjrInvEmptyGrid(opts) {
  opts = opts || {};
  if (opts.filtered) {
    return '<div class="hig-empty kjr-grid-empty"><div class="hig-empty-icon">🔍</div>' +
      '<div class="hig-empty-title">No matches</div>' +
      '<div class="hig-empty-sub">Nothing matches the current search or filters. Clear them to see everything.</div></div>';
  }
  return '<div class="hig-empty kjr-grid-empty"><div class="hig-empty-icon">' + opts.icon + '</div>' +
    '<div class="hig-empty-title">' + opts.title + '</div>' +
    '<div class="hig-empty-sub">' + opts.sub + '</div>' +
    '<div class="hig-empty-action"><button type="button" class="btn btn-primary" data-kjr-act="add">' + opts.ctaLabel + '</button></div></div>';
}
function kjrGridClick(table, e) {
  var t = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-kjr-act], .kjr-tile') : null;
  if (!t) return;
  var act = t.getAttribute('data-kjr-act');
  if (act === 'alt') { toggleSoldSection(table); return; }
  if (act === 'add') { if (table === 'singles') openAddSingle(); else openAddSlab(); return; }
  var id = t.getAttribute('data-id');
  if (id == null) return;
  // A tile opens the card inspector (v3.72), the order is the grid's own (renderSingles and renderSlabs keep it).
  // Edit lives in the inspector now, one click further.
  kjrInspect(table, id, { trigger: t });
}
function kjrGridBind(table) {
  var wrap = document.getElementById(table + '-grid-wrap');
  if (!wrap || wrap._kjrGridBound) return;
  wrap._kjrGridBound = true;
  wrap.addEventListener('click', function (e) { kjrGridClick(table, e); });
}
function kjrGridClear(table) {
  var grid = document.getElementById(table + '-grid');
  var alt = document.getElementById(table + '-grid-alt');
  if (grid && grid.innerHTML) grid.innerHTML = '';
  if (alt && alt.innerHTML) alt.innerHTML = '';
}
// o: { main, mainSold, inline, alt, altSold, altLabel, showAlt, altOpen, empty }. The rows are the
// ones the list would show, already filtered and sorted by renderSingles / renderSlabs.
function kjrRenderGrid(table, o) {
  var grid = document.getElementById(table + '-grid');
  var alt = document.getElementById(table + '-grid-alt');
  if (!grid) return false;
  kjrGridBind(table);
  // A re-render replaces every tile. Keep keyboard focus on the same card (the edit dialog hands
  // focus back to its tile, and saving re-renders right after).
  var focusId = null;
  try {
    var ae = document.activeElement;
    if (ae && ae.classList && ae.classList.contains('kjr-tile') && (grid.contains(ae) || (alt && alt.contains(ae)))) focusId = ae.getAttribute('data-id');
  } catch (e) { focusId = null; }
  var tiles = o.main.map(function (i) { return kjrTileHtml(i, table, !!o.mainSold); }).join('') +
    (o.inline || []).map(function (i) { return kjrTileHtml(i, table, true); }).join('');
  grid.innerHTML = tiles || kjrInvEmptyGrid(o.empty);
  if (alt) {
    alt.innerHTML = o.showAlt
      ? '<button type="button" class="sold-section-toggle" data-kjr-act="alt" aria-expanded="' + (o.altOpen ? 'true' : 'false') + '">' +
          '<span aria-hidden="true">' + (o.altOpen ? '▼' : '▶') + '</span><span>' + (o.altOpen ? 'Hide ' : 'Show ') + kjrEscape(o.altLabel) + '</span>' +
          '<span class="sold-count-badge">' + o.alt.length + '</span></button>' +
        (o.altOpen ? '<div class="kjr-grid">' + o.alt.map(function (i) { return kjrTileHtml(i, table, !!o.altSold); }).join('') + '</div>' : '')
      : '';
  }
  if (focusId !== null) {
    var tilesNow = (grid.querySelectorAll ? Array.prototype.slice.call(grid.querySelectorAll('.kjr-tile')) : [])
      .concat(alt && alt.querySelectorAll ? Array.prototype.slice.call(alt.querySelectorAll('.kjr-tile')) : []);
    for (var k = 0; k < tilesNow.length; k++) {
      if (tilesNow[k].getAttribute('data-id') === focusId) { try { tilesNow[k].focus({ preventScroll: true }); } catch (e2) { /* focus is a nicety */ } break; }
    }
  }
  kjrObserveCardImages(document.getElementById(table === 'singles' ? 'page-inventory' : 'page-slabs'), table);
  return true;
}

// ── Grid / List preference, per tab, on this device. Default is the list, so nothing changes
// until the grid is picked.
var KJR_VIEW_KEYS = { singles: 'kjr_view_singles', slabs: 'kjr_view_slabs' };
var _kjrViewMem = {};
function kjrViewMode(table) {
  if (!KJR_VIEW_KEYS[table]) return 'list';
  if (_kjrViewMem[table]) return _kjrViewMem[table];
  try { return localStorage.getItem(KJR_VIEW_KEYS[table]) === 'grid' ? 'grid' : 'list'; } catch (e) { return 'list'; }
}
// Keeps the page class and the two buttons in step with the preference. Returns the mode.
function kjrViewApply(table) {
  var mode = kjrViewMode(table);
  if (mode === 'grid' && !document.getElementById(table + '-grid')) mode = 'list'; // no grid markup (stale page): stay on the table
  var page = document.getElementById(table === 'singles' ? 'page-inventory' : 'page-slabs');
  if (page && page.classList) page.classList.toggle('kjr-view-grid', mode === 'grid');
  var toggle = document.getElementById('vt-' + table);
  if (toggle && toggle.querySelectorAll) {
    Array.prototype.forEach.call(toggle.querySelectorAll('[data-view]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-view') === mode ? 'true' : 'false');
    });
  }
  if (mode !== 'grid') kjrGridClear(table);
  return mode;
}
function kjrSetView(table, mode) {
  if (!KJR_VIEW_KEYS[table]) return;
  mode = mode === 'grid' ? 'grid' : 'list';
  // A preference, not data. If storage is blocked the choice still holds for this session (the
  // in-memory copy), otherwise localStorage alone is the source, so another tab's pick is honoured.
  try { localStorage.setItem(KJR_VIEW_KEYS[table], mode); delete _kjrViewMem[table]; } catch (e) { _kjrViewMem[table] = mode; }
  // The grid has no checkboxes yet, so a selection made in the list would be invisible and still
  // reachable from the bulk bar. Clear it on the way in.
  if (mode === 'grid' && typeof selectedIds === 'object' && selectedIds[table] && selectedIds[table].size) {
    selectedIds[table].clear();
    var allCb = document.getElementById('cb-all-' + table);
    if (allCb) { allCb.checked = false; allCb.indeterminate = false; }
    if (typeof updateBulkBar === 'function') updateBulkBar(table);
    if (typeof toast === 'function') toast('Selection cleared, the grid has no bulk select yet');
  }
  if (table === 'singles') renderSingles(); else renderSlabs();
}

// ═════════════ Navigation shell and phone Holdings (v3.73) ═════════════
// Redesign Step 6a. The sidebar, the rail and the phone header are one element, .topbar (index.html, and styles.css
// "Navigation shell"). This section is the part of them that needs script: the counts beside Singles, Slabs, ETBs and
// Boxes & packs, the rail's tooltips and the phone's Holdings rows. Everything here reads DB and the page. None of it
// writes a row, marks one dirty, saves or fetches.

// ── Sidebar counts. The rows you hold in each place, counted the way the page itself counts them: Singles and Slabs by
// status Available (a row with no status is Available), the Sealed tables by their own "on hand" test
// (kjrIsActiveStatus: ETBs In Stock, boxes Unopened or Reserved, packs Sealed or Reserved), and Boxes & packs is the
// boxes and the packs added together. A pure read of db (DB when none is given).
function kjrNavCounts(db) {
  var src = db || (typeof DB !== 'undefined' ? DB : null) || {};
  var rows = function (t) { return Array.isArray(src[t]) ? src[t] : []; };
  var available = function (t) {
    var n = 0, list = rows(t);
    for (var i = 0; i < list.length; i++) { if (list[i] && typeof list[i] === 'object' && String(list[i].status || 'Available') === 'Available') n++; }
    return n;
  };
  var onHand = function (t) {
    var n = 0, list = rows(t);
    for (var i = 0; i < list.length; i++) { if (list[i] && typeof list[i] === 'object' && kjrIsActiveStatus(t, list[i].status)) n++; }
    return n;
  };
  return { singles: available('singles'), slabs: available('slabs'), etbs: onHand('etbs'), boxes: onHand('boosterBoxes') + onHand('boosterPacks') };
}
// Writes the four counts into the sidebar, and the same four into the phone's Collection switcher (index.html #kjr-coll), from
// the one read above, so the two can never disagree. Called after the renders that can change them and once at boot. It can
// never get in the way of a render: a failure here is swallowed, the counts are a nicety.
function kjrNavCountsRefresh() {
  try {
    var c = kjrNavCounts();
    var put = function (id, n) {
      var el = document.getElementById(id);
      var text = Number(n).toLocaleString('en-SG');
      if (el && el.textContent !== text) el.textContent = text;
    };
    put('nav-count-inventory', c.singles);
    put('nav-count-slabs', c.slabs);
    put('nav-count-etbs', c.etbs);
    put('nav-count-boosterBoxes', c.boxes);
    put('kjr-coll-count-inventory', c.singles);
    put('kjr-coll-count-slabs', c.slabs);
    put('kjr-coll-count-etbs', c.etbs);
    put('kjr-coll-count-boosterBoxes', c.boxes);
    return c;
  } catch (e) { return null; }
}

// ── The rail's tooltips. On the 64px rail the labels are hidden, so a hover or keyboard focus shows the control's name in
// a bubble to its right. It is one fixed element, not a child of the item: the nav scrolls, and a scroll container clips
// a child that sticks out of it. The text is the control's data-tip, else its aria-label, plus the count the sidebar shows
// beside a nav item. A native title is lifted while the bubble shows, so the browser does not draw a second one.
var KJR_RAIL_MQ = '(min-width: 601px) and (max-width: 1279px)';
var KJR_RAIL_SPLIT_MQ = '(min-width: 1280px) and (max-width: 1599px)'; // the sidebar is a rail here too while the card inspector is open
function kjrRailActive() {
  try {
    if (!window.matchMedia) return false;
    if (window.matchMedia(KJR_RAIL_MQ).matches) return true;
    return window.matchMedia(KJR_RAIL_SPLIT_MQ).matches && !!(document.body && document.body.classList && document.body.classList.contains('kjr-insp-open'));
  } catch (e) { return false; }
}
function kjrNavTipText(el) {
  if (!el || typeof el.getAttribute !== 'function') return '';
  var tip = el.getAttribute('data-tip');
  if (tip) return String(tip);
  var text = el.getAttribute('aria-label') || '';
  var n = typeof el.querySelector === 'function' ? el.querySelector('.kjr-nav-count') : null;
  var count = n ? String(n.textContent || '').trim() : '';
  return text && count ? text + ' · ' + count : text;
}
function kjrNavTipInstall() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  var shell = document.querySelector('.topbar');
  if (!shell || shell._kjrTipBound || typeof shell.addEventListener !== 'function') return;
  shell._kjrTipBound = true;
  var tip = null, current = null, lifted = null;
  var controlOf = function (e) {
    var t = e && e.target;
    return t && typeof t.closest === 'function' ? t.closest('.nav-btn, .kjr-side-search, .kjr-side-add, .logo, #sync-indicator, #settings-btn') : null;
  };
  var hide = function () {
    if (tip) { tip.classList.remove('show'); tip.hidden = true; }
    if (lifted) { if (!lifted.el.getAttribute('title')) lifted.el.setAttribute('title', lifted.title); lifted = null; } // not over a newer title the sync status set meanwhile
    current = null;
  };
  var show = function (el) {
    if (!el || !kjrRailActive()) return;
    var text = kjrNavTipText(el);
    if (!text) return;
    if (current === el) return;
    hide();
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'kjr-tip';
      tip.hidden = true;
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('aria-hidden', 'true'); // the control already has its name, this is only the sighted copy
      document.body.appendChild(tip);
    }
    var title = el.getAttribute('title');
    if (title) { el.removeAttribute('title'); lifted = { el: el, title: title }; }
    tip.textContent = text;
    tip.hidden = false;
    var r = el.getBoundingClientRect();
    var tr = tip.getBoundingClientRect(); // measured while still transparent, so the fade-in has something to start from
    var top = Math.round(r.top + (r.height - tr.height) / 2);
    top = Math.max(8, Math.min(top, (window.innerHeight || 0) - tr.height - 8));
    tip.style.left = Math.round(r.right + 10) + 'px';
    tip.style.top = top + 'px';
    tip.classList.add('show');
    current = el;
  };
  shell.addEventListener('mouseover', function (e) { var el = controlOf(e); if (el) show(el); });
  shell.addEventListener('mouseout', function (e) {
    var to = e && e.relatedTarget;
    if (current && to && typeof current.contains === 'function' && current.contains(to)) return;
    hide();
  });
  shell.addEventListener('focusin', function (e) {
    var el = controlOf(e);
    var keyboard = true;
    try { keyboard = !!(el && el.matches(':focus-visible')); } catch (err) { keyboard = true; }
    if (el && keyboard) show(el);
  });
  shell.addEventListener('focusout', hide);
  // Touch (v3.74): a long press shows the label. Registered ahead of the click listener below on purpose: the click that ends a
  // long press is swallowed with stopImmediatePropagation, and that listener would otherwise hide the label the same instant.
  kjrNavTouchTips(shell, show, hide, controlOf);
  shell.addEventListener('click', hide, true); // capture: the Settings button stops its click from bubbling
  shell.addEventListener('keydown', function (e) { if (e && e.key === 'Escape') hide(); });
  shell.addEventListener('scroll', hide, true); // the nav scrolling moves the item out from under the bubble
  window.addEventListener('resize', hide);
}
// A touch screen has no hover, so a long press (about 450ms) on a rail control shows the same bubble the pointer gets, for about 2.5
// seconds or until the next touch. The click that ends the long press is swallowed, so it does not also navigate. A short tap, a
// scroll of the nav and a mouse are untouched, and where the rail is not showing (a phone has its header and its tab bar) this does
// nothing. The hover media query is read at the moment of the press, so a device that changes its input is followed.
function kjrNavTouchTips(shell, show, hide, controlOf) {
  var LONG_MS = 450, SHOW_MS = 2500, SLOP = 10;
  var timer = null, hideTimer = null, startX = 0, startY = 0, pressed = null, swallow = false;
  var touchOnly = function () { try { return !!(window.matchMedia && window.matchMedia('(hover: none)').matches); } catch (err) { return false; } };
  var cancel = function () { if (timer) { clearTimeout(timer); timer = null; } };
  var hideNow = function () { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } hide(); };
  shell.addEventListener('pointerdown', function (e) {
    if (!e || e.pointerType === 'mouse') return;
    swallow = false; // a new touch is a new gesture: the click of the last long press, if there was one, has come and gone
    cancel();
    hideNow(); // the next touch puts away a label that is still up
    if (!touchOnly() || !kjrRailActive()) return;
    var el = controlOf(e);
    if (!el) return;
    pressed = el;
    startX = e.clientX; startY = e.clientY;
    timer = setTimeout(function () {
      timer = null;
      show(pressed);
      swallow = true;
      hideTimer = setTimeout(hideNow, SHOW_MS);
    }, LONG_MS);
  }, true);
  shell.addEventListener('pointermove', function (e) {
    if (timer && e && (Math.abs(e.clientX - startX) > SLOP || Math.abs(e.clientY - startY) > SLOP)) cancel(); // the nav is scrolling
  }, true);
  shell.addEventListener('pointerup', cancel, true);
  shell.addEventListener('pointercancel', cancel, true);
  shell.addEventListener('click', function (e) {
    if (!swallow) return;
    swallow = false;
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (e && typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    else if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
  }, true);
  // A long press on a rail control would otherwise raise the system menu or a text selection on some touch browsers.
  shell.addEventListener('contextmenu', function (e) {
    if (touchOnly() && kjrRailActive() && controlOf(e)) e.preventDefault();
  });
  document.addEventListener('pointerdown', function (e) {
    if (hideTimer && e && e.pointerType !== 'mouse' && !(typeof shell.contains === 'function' && shell.contains(e.target))) hideNow(); // a touch outside the rail
  }, true);
}

// ── Phone Holdings rows. At 600px and below, in the list view and not in the Tables layout, Singles and Slabs show one row
// per card in place of the squeezed table: art, name, a line under it (set and language, or grader and grade), the value
// and the gain against cost. The table is still built by renderSingles and renderSlabs and CSS hides it, so nothing
// about its markup or handlers moves. The rows are built from the same filtered, sorted lists, the same way the grid is
// (kjrRenderGrid takes the same options), and only when this applies, so a desktop builds none. The page gets .kjr-hold-on
// once they are drawn, which is what hides the table, so a page that failed to draw them keeps its table.
function kjrHoldOn() {
  return typeof _kjrCompactTap === 'function' && _kjrCompactTap();
}
// One row. Only strings from the row go through kjrEscape, and the row is a button with no handler of its own: the
// container's one delegated listener opens the card inspector (kjrInspectBindRows).
function kjrHoldRowHtml(item, table, isSold) {
  var E = kjrEscape;
  var isSlab = table === 'slabs';
  var name = String(item.name || '-');
  var qty = isSlab ? 1 : (parseInt(item.qty, 10) || 1);
  var mi = effectiveMarketInfo(item);
  var cost = parseFloat(item.costPrice) || 0;
  var money = mi.value > 0 ? kjrTileMoney(mi.value) : '';
  var price = money ? (mi.isEstimate ? '~' : '') + money : '-';
  var pct = mi.isEstimate ? null : kjrTilePct(mi.value, cost); // an estimate from cost has no gain to show
  var subText, subHtml;
  if (isSlab) {
    var meta = kjrSlabMeta(item);
    subText = meta.grader + ' ' + meta.grade;
    subHtml = E(subText);
  } else {
    var lang = String(item.language || 'EN').trim().toUpperCase() || 'EN'; // blank has always meant EN in this app
    var set = String(item.set || '').trim();
    subText = (set ? set + ' · ' : '') + lang;
    subHtml = (set ? E(set) + ' · ' : '') + '<span class="kjr-hold-lang">' + E(lang) + '</span>';
  }
  if (qty > 1) { subText += ' · ×' + qty; subHtml += ' · ×' + qty; }
  if (isSold) { subText += ' · Sold'; subHtml += ' · Sold'; } // the dimmed art is only visual, the word says it
  var gainSpoken = pct && pct.cls ? ', ' + kjrTilePctSpoken(pct) : '';
  var spoken = name + ', ' + subText + ', ' + (money ? (mi.isEstimate ? 'estimated ' : '') + money : 'no price') + gainSpoken;
  return '<button type="button" class="kjr-hold-row' + (isSold ? ' is-sold' : '') + '" data-table="' + table + '" data-id="' + E(item.id) + '" aria-label="' + E(spoken) + '">' +
    kjrThumbHtml(item, table) +
    '<span class="kjr-hold-body"><span class="kjr-hold-name">' + E(name) + '</span><span class="kjr-hold-sub">' + subHtml + '</span></span>' +
    '<span class="kjr-hold-val"><span class="kjr-hold-price">' + E(price) + '</span>' +
      (pct ? '<span class="kjr-hold-pct ' + pct.cls + '">' + E(pct.text) + '</span>' : '') + '</span>' +
  '</button>';
}
function kjrHoldRowsHtml(rows, table, isSold) {
  return (rows || []).map(function (i) { return kjrHoldRowHtml(i, table, isSold); }).join('');
}
function kjrHoldPage(table) { return document.getElementById(table === 'singles' ? 'page-inventory' : 'page-slabs'); }
// Which control in the two containers has focus, as a key kjrHoldFocusBack can find again after a redraw.
function kjrHoldFocusKey(list, alt) {
  try {
    var ae = document.activeElement;
    if (!ae || typeof ae.getAttribute !== 'function') return '';
    var inside = (list && typeof list.contains === 'function' && list.contains(ae)) || (alt && typeof alt.contains === 'function' && alt.contains(ae));
    if (!inside) return '';
    if (ae.getAttribute('data-id') != null) return 'id:' + ae.getAttribute('data-id');
    if (ae.getAttribute('data-kjr-act')) return 'act:' + ae.getAttribute('data-kjr-act');
  } catch (e) { /* a focus nicety only */ }
  return '';
}
function kjrHoldFocusBack(key, list, alt) {
  if (!key) return false;
  var boxes = [list, alt];
  for (var b = 0; b < boxes.length; b++) {
    var els = boxes[b] && typeof boxes[b].querySelectorAll === 'function' ? boxes[b].querySelectorAll('[data-id], [data-kjr-act]') : [];
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-id') != null ? 'id:' + els[i].getAttribute('data-id') : 'act:' + els[i].getAttribute('data-kjr-act');
      if (k !== key) continue;
      try { els[i].focus({ preventScroll: true }); } catch (e) { /* focus is a nicety */ }
      return true;
    }
  }
  return false;
}
// o: the options kjrRenderGrid takes ({ main, mainSold, inline, alt, altSold, altLabel, showAlt, altOpen, empty }). The
// order is the table's: the main list, the inline Sold rows (status "all"), then the other section while it is open, so
// "Card N of M" in the inspector follows what is on screen (_kjrInspectOrder is set by the render, from the same lists).
function kjrRenderHoldings(table, o) {
  var list = document.getElementById(table + '-cards');
  var alt = document.getElementById(table + '-sold-cards');
  if (!list || !o) return false;
  var key = kjrHoldFocusKey(list, alt);
  var rows = kjrHoldRowsHtml(o.main, table, !!o.mainSold) + kjrHoldRowsHtml(o.inline, table, true);
  list.innerHTML = rows || kjrInvEmptyGrid(o.empty);
  if (alt) {
    alt.innerHTML = o.showAlt
      ? '<button type="button" class="sold-section-toggle" data-kjr-act="alt" aria-expanded="' + (o.altOpen ? 'true' : 'false') + '">' +
          '<span aria-hidden="true">' + (o.altOpen ? '▼' : '▶') + '</span><span>' + (o.altOpen ? 'Hide ' : 'Show ') + kjrEscape(o.altLabel) + '</span>' +
          '<span class="sold-count-badge">' + (o.alt || []).length + '</span></button>' +
        (o.altOpen ? '<div class="kjr-hold">' + kjrHoldRowsHtml(o.alt, table, !!o.altSold) + '</div>' : '')
      : '';
  }
  var page = kjrHoldPage(table);
  if (page && page.classList) page.classList.add('kjr-hold-on');
  kjrHoldFocusBack(key, list, alt);
  if (typeof kjrHoldSortSync === 'function') kjrHoldSortSync(table); // the Sort select shows what the headers last set (v3.74)
  return true;
}
// Draws the rows when the phone list view applies, otherwise empties them and gives the page back its table.
function kjrHoldApply(table, o) {
  if (!kjrHoldOn()) { kjrHoldClear(table); return false; }
  return kjrRenderHoldings(table, o);
}
function kjrHoldClear(table) {
  var list = document.getElementById(table + '-cards');
  var alt = document.getElementById(table + '-sold-cards');
  if (list && list.innerHTML) list.innerHTML = '';
  if (alt && alt.innerHTML) alt.innerHTML = '';
  var page = kjrHoldPage(table);
  if (page && page.classList) page.classList.remove('kjr-hold-on');
}
// The window crossed 600px, or the layout switch (More, Layout) changed: redraw the page that is showing, empty the other.
function kjrHoldRefresh() {
  ['singles', 'slabs'].forEach(function (t) {
    var page = kjrHoldPage(t);
    var showing = !!(page && page.classList && page.classList.contains('active'));
    if (!kjrHoldOn()) kjrHoldClear(t);
    else if (showing) { if (t === 'singles') renderSingles(); else renderSlabs(); }
  });
}
// One delegated click for a container: a row opens the card inspector (the order is the list's own), the Sold toggle and the
// empty-state button do what they do in the grid.
function kjrHoldClick(table, e) {
  var t = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-kjr-act], .kjr-hold-row') : null;
  if (!t) return false;
  var act = t.getAttribute('data-kjr-act');
  if (act === 'alt') { toggleSoldSection(table); return true; }
  if (act === 'add') { if (table === 'singles') openAddSingle(); else openAddSlab(); return true; }
  var id = t.getAttribute('data-id');
  if (id == null || id === '') return false;
  return kjrInspect(table, id, { trigger: t });
}

(function kjrNavInstall() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  kjrNavTipInstall();
  kjrNavCountsRefresh(); // the first renders ran before this file loaded, so draw the counts once DB is hydrated
  try {
    var mq = window.matchMedia && window.matchMedia('(max-width:600px)');
    var onChange = function () { kjrHoldRefresh(); };
    if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (mq && typeof mq.addListener === 'function') mq.addListener(onChange);
  } catch (e) { /* no media query support, the rows are drawn by each render */ }
})();

// ── Wide tables scroll sideways (iPad pass, v3.85) ──
// Above 1000px a .tbl-wrap leaves its table overflowing so the header can stick to the page (styles.css, "Sticky-header enabler"), and the
// .card around the wrap clips (overflow: clip). A table wider than its card, the Slabs, Sales and eBay tables on a 1024px iPad with the rail
// or beside the open card panel, lost its right-hand columns that way, Actions included, with nothing to scroll. kjrTblFit puts .kjr-wide on
// a wrap whose table does not fit and takes it off one that does, and styles.css makes a .kjr-wide wrap scroll sideways. A table that fits
// keeps its sticky header. It reads two sizes and toggles one class: no row is touched, nothing is saved or marked dirty.
function kjrTblFit(wrap) {
  if (!wrap || !wrap.classList) return false;
  var wide = wrap.scrollWidth > wrap.clientWidth + 1;
  if (wrap.classList.contains('kjr-wide') !== wide) wrap.classList.toggle('kjr-wide', wide);
  return wide;
}
(function kjrTblFitInstall() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof ResizeObserver !== 'function') return;
  try {
    var wraps = document.querySelectorAll('.tbl-wrap');
    if (!wraps || !wraps.length) return;
    var queued = false;
    var run = function () {
      queued = false;
      for (var i = 0; i < wraps.length; i++) kjrTblFit(wraps[i]);
    };
    // The toggle waits for the next frame, so changing a wrap's overflow never resizes what the observer is still reporting on.
    var ask = function () {
      if (queued) return;
      queued = true;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 0);
    };
    var ro = new ResizeObserver(ask);
    for (var j = 0; j < wraps.length; j++) {
      ro.observe(wraps[j]);
      var table = wraps[j].querySelector('table');
      if (table) ro.observe(table);
    }
    ask();
  } catch (e) { /* no ResizeObserver, a wrap keeps the stylesheet's own overflow as before */ }
})();

// ═════════════ Card inspector (v3.72) ═════════════
// Redesign Step 5. One panel shows one card or slab. It is a read-and-launch surface: it never writes a row itself.
// Every change goes through the function the list already uses (markStatus, openEditSingle and openEditSlab,
// openListingFor, refreshPrice, deleteItem, and for a price the guard is holding kjrPriceHoldAccept, kjrPriceHoldReject
// and kjrPriceHoldsOpen, v3.88), so undo, the changelog, the sync queue and the Dealer guard behave exactly as they do from a row.
//   901px and wider  a non-modal panel fixed to the right (#kjr-inspector). Not a focus trap, Esc closes it.
//   900px and below  the same content in a full-height sheet (#kjr-insp-sheet), a dialog opened through
//                    kjrModalCtrl, so scroll lock, the Back button, Esc and focus return come for free.
// Only one of the two hosts holds content at a time, so every id inside the content stays unique.
// "Card N of M" and the arrow keys follow the list the card was opened from. renderSingles and renderSlabs keep that
// order in _kjrInspectOrder (app.js), the Overview passes the tiles it drew. While it is open the panel redraws after
// every list redraw and every dialog close, finding its card again by id.
var _kjrInsp = null; // { table, id, order, src, trigger, mode, page, deleting, zone, focusKey } while it is open
var KJR_INSP_ZONES = {
  singles: ['singles-body', 'singles-sold-body', 'singles-grid', 'singles-grid-alt', 'singles-cards', 'singles-sold-cards'],
  slabs: ['slabs-body', 'slabs-sold-body', 'slabs-grid', 'slabs-grid-alt', 'slabs-cards', 'slabs-sold-cards']
};
var KJR_INSP_MQ = '(max-width: 900px)';
var KJR_INSP_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
var KJR_INSP_ICON = {
  prev: KJR_INSP_SVG + '<path d="m15 6-6 6 6 6"/></svg>',
  next: KJR_INSP_SVG + '<path d="m9 6 6 6-6 6"/></svg>',
  close: KJR_INSP_SVG + '<path d="M6 6l12 12M18 6 6 18"/></svg>',
  clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
};

// ── Builders. They read a row and return markup, nothing here touches the page or writes anything.

// Whole dollars with thousands separators, '' for a value that is not a number or is negative.
function kjrInspectMoney(v) {
  var n = parseFloat(v);
  if (!isFinite(n) || n < 0) return '';
  var whole = Math.round(n);
  return n > 0 && whole < 1 ? '<S$1' : 'S$' + whole.toLocaleString('en-SG');
}
// The PriceCharting search for a card, behind the inspector's "Check on PriceCharting" menu link: the card's name, plus the word
// PriceCharting files a Japanese (" japanese") or Chinese (CN or ZH, " chinese") card under. The query is percent-encoded here, so a
// name with &, #, quotes or spaces can not leave the q parameter, and the caller escapes the whole URL for the attribute. The host and
// path are fixed, a row never chooses where the link goes. '' when the row has no name to search for.
function kjrPriceChartingUrl(item) {
  var name = String(item && item.name != null ? item.name : '').trim();
  if (!name) return '';
  var lang = String(item.language || 'EN').trim().toUpperCase();
  var word = lang === 'JP' ? ' japanese' : (lang === 'CN' || lang === 'ZH' ? ' chinese' : '');
  return 'https://www.pricecharting.com/search-products?type=prices&q=' + encodeURIComponent(name + word);
}
// Only http and https links are ever put in an href, whatever a row holds. '' otherwise.
function kjrInspectSafeUrl(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s || s.length > 500 || /[\s\u0000-\u001f]/.test(s)) return '';
  try {
    var u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : '';
  } catch (e) { return ''; }
}
// The card number for the set line: "215/203" when the name carries both parts, else the number the pricing code reads.
function kjrInspectCardNumber(name) {
  var s = String(name == null ? '' : name);
  var m = s.match(/(?:^|[\s(#])(\d{1,4}\s?\/\s?\d{1,4})(?=$|[\s),])/);
  if (m) return m[1].replace(/\s+/g, '');
  return typeof _tcgdexNumber === 'function' ? _tcgdexNumber(s) : '';
}
// Where the card is listed. Carousell shows when the row has a Carousell link or the listing workspace marked it
// listed or reserved, unless the workspace says it came down. eBay shows when the row has an eBay link.
function kjrInspectListed(item) {
  var meta = item && item.listingMeta && typeof item.listingMeta === 'object' ? item.listingMeta : null;
  var status = meta && typeof meta.listingStatus === 'string' ? meta.listingStatus : '';
  var cText = String(item && item.carousellUrl != null ? item.carousellUrl : '').trim();
  var eText = String(item && item.ebayUrl != null ? item.ebayUrl : '').trim();
  var carousell = '';
  if (status === 'reserved') carousell = 'Reserved on Carousell';
  else if (status === 'listed' || (cText && status !== 'removed' && status !== 'sold' && status !== 'not_listed')) carousell = 'Listed on Carousell';
  return { carousell: carousell, ebay: eText ? 'Listed on eBay' : '', carousellUrl: kjrInspectSafeUrl(cText), ebayUrl: kjrInspectSafeUrl(eText) };
}
// A price source string in plain words. Anything unknown is shown as stored.
function kjrInspectSourceText(source) {
  var s = String(source == null ? '' : source).trim();
  if (!s) return '';
  if (/^TCGdex \(TCGplayer( #\d+)?\)$/i.test(s)) return 'TCGplayer market via TCGdex'; // a mislinked card's source names its product
  if (/^TCGdex \(Cardmarket\)$/i.test(s)) return 'Cardmarket trend via TCGdex';
  if (/^manual$/i.test(s)) return 'Manual price';
  if (/^PPT \(Japanese\)$/i.test(s)) return 'TCGplayer market (Japanese) via PokemonPriceTracker';
  if (/^PPT\b/i.test(s)) return 'eBay sold average via PokemonPriceTracker';
  return s;
}
// The line under the chart: where the price came from and how long ago it was checked. A row with no history says
// what it can: a non-English single the queue does not price is priced by hand, a price with no record was typed in, an empty one says why.
function kjrInspectPriceLine(table, item, now) {
  var hist = Array.isArray(item.priceHistory) ? item.priceHistory : [];
  var last = hist.length ? hist[hist.length - 1] : null;
  // "Checked" is the newest check of the price, a same-value re-check included (kjrPriceCheckedTs, the one reading the Overview and the
  // list dots share). A re-price to the stored value appends no history, so the last entry's date alone said "checked 49 days ago"
  // for a card that was checked today.
  var ts = typeof kjrPriceCheckedTs === 'function' ? kjrPriceCheckedTs(item) : 0;
  var ago = ts && typeof kjrOverviewCheckedText === 'function' ? kjrOverviewCheckedText(ts, now) : '';
  // a stored price that is not counted (kjrIsStaleEstimate), so the line says why: a raw card price on a graded slab (v4.16), or an old
  // fuzzy PokemonPriceTracker match on a non-English single (v3.85)
  if (typeof kjrIsStaleEstimate === 'function' && kjrIsStaleEstimate(item)) {
    if (_kjrIsSlabRow(item)) return 'Raw card price, counted at cost until a graded price is found';
    return kjrHasOtherPrintingPrice(item) ? 'Pokémon Center price, counted at cost until this printing is priced'
      : 'Old PokemonPriceTracker match, counted at cost until it is priced again';
  }
  if (last && typeof last === 'object') {
    var text = kjrInspectSourceText(last.source) || 'Price source not recorded';
    return ago ? text + ' · checked ' + ago : text;
  }
  var lang = String(item.language || 'EN').trim().toUpperCase() || 'EN';
  if (table !== 'slabs' && lang !== 'EN' && !(typeof _kjrJapaneseLane === 'function' && _kjrJapaneseLane(item))) {
    // priced by hand. A Japanese single with a card number and a matched card is not one of these once the Japanese lane is on (v3.85, v3.89), so it
    // falls through to the typed-in and not-checked-yet lines below. One without a number says what to add, like an English card, and one with a
    // number and no matched card says it needs the match first (the shared wording of _kjrManualReason).
    var jaLangs = typeof _kjrPptJaLangs === 'function' ? _kjrPptJaLangs() : [];
    if (jaLangs.indexOf(lang) >= 0 && !kjrIsCustomCard(item)) return typeof _kjrManualReason === 'function' ? _kjrManualReason(item) : 'Add or fix the card number for exact pricing';
    return 'Manual price, no free source for this language';
  }
  if (parseFloat(item.marketPrice) > 0) return ago ? 'Manual price · checked ' + ago : 'Manual price';
  var why = typeof _mktEmptyCellTitle === 'function' ? _mktEmptyCellTitle(item) : '';
  return why || 'No market price checked yet';
}
// The last 30 days of priceHistory: one point per day (a later entry for the same day wins), oldest first. Entries
// are { date 'YYYY-MM-DD', price in SGD }, a re-price to the same value adds none, so the series can be sparse.
function kjrInspectSeries(item, now) {
  var hist = Array.isArray(item.priceHistory) ? item.priceHistory : [];
  var n = new Date(now || Date.now());
  var end = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  var start = end - 30 * 86400000;
  var byDay = {};
  hist.forEach(function (e) {
    if (!e || typeof e !== 'object') return;
    var price = parseFloat(e.price);
    if (!isFinite(price) || price <= 0) return;
    var d = typeof _parseHistDate === 'function' ? _parseHistDate(e.date) : null;
    if (!d) return;
    var t = d.getTime();
    if (t < start || t > end + 86400000) return; // older than 30 days, or more than a day ahead (a clock that ran fast)
    byDay[t] = { t: t, price: price };
  });
  var points = Object.keys(byDay).map(function (k) { return byDay[k]; }).sort(function (a, b) { return a.t - b.t; });
  return { points: points, start: start, end: end };
}
// The 30-day line, a dashed cost line and a key. Fewer than two points is a one-line empty state. The cost line only
// joins the scale when it is within a factor of three of the market range, otherwise it would flatten the market line
// to nothing, so it is left off the drawing and named in the key instead.
function kjrInspectChartHtml(item, now) {
  var s = kjrInspectSeries(item, now);
  var pts = s.points;
  if (pts.length < 2) return '<p class="kjr-insp-empty">Not enough price history yet</p>';
  var W = 760, H = 200, PX = 8, PY = 14;
  var lo = Infinity, hi = -Infinity;
  pts.forEach(function (p) { if (p.price < lo) lo = p.price; if (p.price > hi) hi = p.price; });
  var marketLo = lo, marketHi = hi;
  var cost = parseFloat(item.costPrice);
  var costOn = false, costOff = '';
  if (isFinite(cost) && cost > 0) {
    if (cost >= marketLo / 3 && cost <= marketHi * 3) { costOn = true; lo = Math.min(lo, cost); hi = Math.max(hi, cost); }
    else costOff = cost > marketHi ? 'above' : 'below';
  }
  var pad = (hi - lo) * 0.12;
  if (!(pad > 0)) pad = Math.max(hi * 0.05, 0.5);
  lo = Math.max(0, lo - pad);
  hi = hi + pad;
  var span = s.end - s.start;
  var x = function (t) { return PX + Math.min(1, Math.max(0, (t - s.start) / span)) * (W - 2 * PX); };
  var y = function (p) { return PY + (1 - (p - lo) / (hi - lo)) * (H - 2 * PY); };
  var r = function (v) { return Math.round(v * 10) / 10; };
  var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + r(x(p.t)) + ' ' + r(y(p.price)); }).join(' ');
  var area = line + ' L' + r(x(pts[pts.length - 1].t)) + ' ' + H + ' L' + r(x(pts[0].t)) + ' ' + H + ' Z';
  var label = 'Market price over the last 30 days, ' + pts.length + ' readings, from ' + kjrInspectMoney(marketLo) + ' to ' + kjrInspectMoney(marketHi) +
    (costOn ? ', with your cost of ' + kjrInspectMoney(cost) + ' as a dashed line' : '');
  var key = '<span class="kjr-insp-key"><i class="m" aria-hidden="true"></i>Market</span>';
  if (costOn) key += '<span class="kjr-insp-key"><i class="c" aria-hidden="true"></i>Cost ' + kjrEscape(kjrInspectMoney(cost)) + '</span>';
  else if (costOff) key += '<span class="kjr-insp-key">Cost ' + kjrEscape(kjrInspectMoney(cost)) + ', ' + costOff + ' the scale</span>';
  return '<svg class="kjr-insp-chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + kjrEscape(label) + '">' +
      '<defs><linearGradient id="kjr-insp-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="kjr-insp-fa"/><stop offset="1" class="kjr-insp-fb"/></linearGradient></defs>' +
      '<path class="kjr-insp-area" d="' + area + '"/>' +
      (costOn ? '<path class="kjr-insp-costline" d="M' + PX + ' ' + r(y(cost)) + ' L' + (W - PX) + ' ' + r(y(cost)) + '" vector-effect="non-scaling-stroke"/>' : '') +
      '<path class="kjr-insp-line" d="' + line + '" vector-effect="non-scaling-stroke"/>' +
    '</svg><div class="kjr-insp-legend">' + key + '</div>';
}
// Can the price be refreshed from here, and if not, why. Same guards as the queue: a local preview never prices,
// and a single with no automatic source (non-English other than a Japanese one with a card number and a matched card, or no card number) is priced by hand.
function kjrInspectRefreshInfo(table, item) {
  if (typeof isLocalhostPreview === 'function' && isLocalhostPreview()) {
    return { ok: false, why: 'Price refresh is disabled in local preview (sync off). Use the live site.' };
  }
  if (table === 'singles' && typeof _queueLaneFor === 'function' && _queueLaneFor(item) === 'manual') {
    if (kjrIsCustomCard(item)) return { ok: false, why: 'Custom card, price by hand (no auto-match)' };
    var lang = String(item.language || 'EN').trim().toUpperCase() || 'EN';
    // the shared wording (_kjrManualReason): a Japanese single without a number is told to add one, as an English card is
    if (typeof _kjrManualReason === 'function') return { ok: false, why: _kjrManualReason(item) };
    return { ok: false, why: lang !== 'EN' ? 'Manual price, no free source for this language' : 'Add or fix the card number for exact pricing' };
  }
  return { ok: true, why: '' };
}
// The art stage. Slabs draw the case with its grader bar (the grid's drawing, scaled up). A single shows the large
// image when its base is known, else the neutral placeholder (non-English, no id, a miss or a failed load), and a
// placeholder a lookup can still fill is observed under the key 'inspector'. A large image that failed to load falls
// back to the small one for as long as that one works.
function kjrInspectArtHtml(table, item, sold) {
  var inner;
  if (table === 'slabs') {
    inner = '<div class="kjr-insp-slabwrap">' + kjrSlabArtHtml(item, 'tile') + '</div>';
  } else {
    var st = kjrArtState(item, 'singles');
    var sz = st.state === 'hit' && _kjrImgBroken[kjrCardImageUrl(st.base, 'high')] ? 'c' : 'h';
    inner = '<div class="kjr-insp-card">' + kjrArtSlot(st, sz, 'kjr-insp-art') + '<span class="kjr-insp-sheen" aria-hidden="true"></span></div>';
  }
  return '<div class="kjr-insp-stage' + (sold ? ' is-sold' : '') + '" aria-hidden="true">' + inner + '</div>';
}
// The whole panel for one row. view: { n, total, hasPrev, hasNext, now }. Every value from the row is escaped.
function kjrInspectHtml(table, item, view) {
  view = view || {};
  var E = kjrEscape;
  var isSlab = table === 'slabs';
  var sold = String(item.status || 'Available') === 'Sold';
  var name = String(item.name || '-');
  var lang = String(item.language || 'EN').trim().toUpperCase() || 'EN';
  var qty = isSlab ? 1 : (parseInt(item.qty, 10) || 1);
  var now = view.now || Date.now();
  var mi = effectiveMarketInfo(item);
  var cost = parseFloat(item.costPrice);
  var hasCost = isFinite(cost) && cost > 0;
  var listed = kjrInspectListed(item);

  // Top bar
  var ib = function (act, label, icon, disabled, title) {
    return '<button type="button" class="kjr-insp-ib" data-insp-act="' + act + '" aria-label="' + E(label) + '" title="' + E(title) + '"' + (disabled ? ' disabled' : '') + '>' + icon + '</button>';
  };
  var top = '<div class="kjr-insp-top"><span class="kjr-insp-count">Card ' + (view.n || 1) + ' of ' + (view.total || 1) + '</span>' +
    ib('prev', 'Previous card', KJR_INSP_ICON.prev, !view.hasPrev, 'Previous card (Up arrow or K)') +
    ib('next', 'Next card', KJR_INSP_ICON.next, !view.hasNext, 'Next card (Down arrow or J)') +
    ib('close', 'Close card details', KJR_INSP_ICON.close, false, 'Close (Esc)') + '</div>';

  // Title, set line and chips
  var setLine = '';
  if (isSlab) {
    var meta = kjrSlabMeta(item);
    var bits = [meta.grader + ' ' + meta.grade];
    if (item.certNo) bits.push(String(item.certNo));
    setLine = '<p class="kjr-insp-set"><span class="kjr-insp-mono">' + E(bits.join(' · ')) + '</span></p>';
  } else {
    var parts = [];
    if (item.set) parts.push(E(item.set));
    var num = item.type === 'sealed' ? '' : kjrInspectCardNumber(name); // a sealed product has no card number, "151" in a set name is not one
    if (num) parts.push('<span class="kjr-insp-mono">' + E(num) + '</span>');
    if (parts.length) setLine = '<p class="kjr-insp-set">' + parts.join(' · ') + '</p>';
  }
  var chips = '<span class="badge b-lang">' + E(lang) + '</span>';
  if (!isSlab && item.condition) chips += '<span class="kjr-insp-chip">' + E(item.condition) + '</span>';
  if (!isSlab && item.type === 'sealed') chips += '<span class="kjr-insp-chip">Sealed</span>';
  // A custom card is priced by hand and never matched (the Custom card switch in the edit form). The chip says so in words, so the
  // missing auto price is explained and not shown by colour alone. Clearing it is the same switch in Edit.
  if (!isSlab && kjrIsCustomCard(item)) chips += '<span class="kjr-insp-chip" title="Priced by hand, never matched to TCGdex">Custom card</span>';
  chips += '<span class="kjr-insp-chip has-dot ' + (sold ? 'sold' : 'stock') + '">' + (sold ? 'Sold' : 'In stock') + '</span>';
  if (!sold && listed.carousell) chips += '<span class="kjr-insp-chip has-dot listed">' + E(listed.carousell) + '</span>';
  if (!sold && listed.ebay) chips += '<span class="kjr-insp-chip has-dot listed">' + E(listed.ebay) + '</span>';
  var head = '<div class="kjr-insp-head"><div><h2 class="kjr-insp-title" id="kjr-insp-title" tabindex="-1">' + E(name) + '</h2>' + setLine + '</div>' +
    '<div class="kjr-insp-chips">' + chips + '</div></div>';

  // Value block: the number, the gain against cost, the 30-day line and where the price came from
  var valueNum = '-', valueSub = [];
  if (mi.value > 0) {
    valueNum = (mi.isEstimate ? '~' : '') + kjrInspectMoney(mi.value);
    if (mi.isEstimate) valueSub.push('Estimate, using cost');
    if (qty > 1) valueSub.push('each, ' + kjrInspectMoney(mi.value * qty) + ' for ' + qty);
  } else {
    valueSub.push('No market price or cost yet');
  }
  var gain = '';
  var pct = !mi.isEstimate && hasCost ? kjrTilePct(mi.value, cost) : null; // an estimate from cost has no gain to show
  if (pct) {
    var diff = mi.value - cost;
    var flat = pct.cls === '';
    var arrow = flat ? '' : '<span aria-hidden="true">' + (diff > 0 ? '▲' : '▼') + '</span> ';
    // The inspector is the detail view: the S$ gain is kjrInspectMoney's, not the tile's kjrTilePct text, so it follows the inspector's own
    // money format. The percentage joins it only from S$10 of cost (below that it says less than the S$ figure), and a flat card keeps its fuller wording.
    var pctOnly = cost >= 10 ? kjrGainPct(mi.value, cost) : null;
    var main = flat ? (cost >= 10 ? 'S$0 · 0%' : 'S$0')
      : (diff > 0 ? '+' : '-') + kjrInspectMoney(Math.abs(diff)) + (pctOnly ? ' · ' + pctOnly.text.replace(/^[▲▼]\s*/, '') : '');
    gain = '<div class="kjr-insp-gain' + (pct.cls === 'pos' ? ' is-up' : (pct.cls === 'neg' ? ' is-down' : '')) + '"><div class="kjr-insp-gain-main">' + arrow + E(main) + '</div>' +
      '<div class="kjr-insp-gain-sub">against ' + E(kjrInspectMoney(cost)) + ' cost</div></div>';
  }
  var value = '<div class="kjr-insp-value"><div class="kjr-insp-vrow"><div><div class="kjr-insp-vlabel">Market value</div>' +
    '<div class="kjr-insp-vnum">' + E(valueNum) + '</div>' +
    (valueSub.length ? '<div class="kjr-insp-vsub">' + E(valueSub.join(' · ')) + '</div>' : '') + '</div>' + gain + '</div>' +
    kjrInspectChartHtml(item, now) +
    '<div class="kjr-insp-src">' + KJR_INSP_ICON.clock + '<span>' + E(kjrInspectPriceLine(table, item, now)) + '</span></div></div>';

  // A price the guard is holding for this card (v3.88, kjrPriceGuard in app.js): said in words, under the value it has not changed, with
  // the same Accept and Reject as the Overview's sheet (the buttons hand over to kjrPriceHoldAccept and kjrPriceHoldReject, see
  // kjrInspectAct) and a way into the sheet. A hold needs a price above zero (kjrPriceHold), and only an Available row can carry one the
  // Overview counts, so a Sold row shows none. The reason, the source and the date are the sheet's own facts.
  var hold = '';
  var wait = !sold && typeof kjrPriceHold === 'function' ? kjrPriceHold(item) : null;
  if (wait) {
    var waitPrice = kjrInspectMoney(wait.price);
    var waitPrev = parseFloat(wait.prev) > 0 ? kjrInspectMoney(wait.prev) : '';
    var waitFacts = [wait.reason, kjrInspectSourceText(wait.source), toDateMmmYyyy(wait.date) || String(wait.date == null ? '' : wait.date)].filter(Boolean);
    var waitBtn = function (act, word) {
      return '<button type="button" class="kjr-insp-btn" data-insp-act="hold-' + act + '" aria-label="' + E(word + ' ' + waitPrice + ' for ' + name) + '">' + E(word) + '</button>';
    };
    hold = '<div class="kjr-insp-hold" role="group" aria-label="Price waiting for your OK">' +
      '<p class="kjr-insp-hold-title">New price ' + E(waitPrice) + ' waiting for your OK</p>' +
      (waitFacts.length ? '<p class="kjr-insp-hold-meta">' + E(waitFacts.join(' · ')) + '</p>' : '') +
      '<p class="kjr-insp-hold-note">It was not applied. Accept uses it, Reject keeps ' + (waitPrev ? E(waitPrev) : 'the card as it is') + '.</p>' +
      '<div class="kjr-insp-hold-acts">' + waitBtn('accept', 'Accept') + waitBtn('reject', 'Reject') + '</div>' +
      '<button type="button" class="kjr-insp-link" data-insp-act="hold-review">See all prices waiting for your OK</button></div>';
  }

  // Details. The redesign dropped the row that counted days in stock, so there is none.
  var rows = '';
  var dd = function (label, valueHtml, empty) {
    rows += '<div><dt>' + E(label) + '</dt><dd' + (empty ? ' class="is-empty"' : '') + '>' + valueHtml + '</dd></div>';
  };
  var bought = toDateMmmYyyy(item.datePurchased);
  var listedOn = isSlab ? toDateMmmYyyy(item.dateListed) : '';
  if (isSlab && !bought && listedOn) dd('Listed', E(listedOn));
  else dd('Bought', bought ? E(bought) : 'Not recorded', !bought);
  var costText = isFinite(cost) && cost >= 0 ? kjrInspectMoney(cost) + (qty > 1 ? ' each' : '') : '';
  dd('Cost', costText ? E(costText) : 'Not set', !costText);
  if (isSlab) {
    var cert = String(item.certNo || '').trim();
    if (!cert) {
      dd('Cert', 'Not recorded', true);
    } else {
      var gd = String(item.grader || '').trim().toUpperCase(), gr = String(item.grade || '').trim().toUpperCase();
      var isTag = gd === 'TAG' || gr.indexOf('TAG') === 0;
      dd('Cert', isTag
        ? '<a class="kjr-insp-mono" href="' + E('https://my.taggrading.com/card/' + encodeURIComponent(cert)) + '" target="_blank" rel="noopener noreferrer">' + E(cert) + ' <span aria-hidden="true">↗</span></a>'
        : '<span class="kjr-insp-mono">' + E(cert) + '</span>');
    }
  }
  var ask = parseFloat(item.listPrice);
  var askText = ask > 0 ? kjrInspectMoney(ask) + (qty > 1 ? ' each' : '') + (!sold && listed.carousell ? ' on Carousell' : '') : '';
  dd('Asking', askText ? E(askText) : 'Not set', !askText);
  if (!isSlab && qty > 1) dd('Quantity', String(qty));
  var notes = String(item.notes == null ? '' : item.notes).trim();
  if (notes) rows += '<div class="kjr-insp-full"><dt>Notes</dt><dd class="kjr-insp-notes">' + E(notes) + '</dd></div>';
  var details = '<dl class="kjr-insp-dl">' + rows + '</dl>';

  // Actions. The "…" reuses the row menu controller (.kjr-more plus the .kjr-rowmenu right after it).
  var menu = '';
  if (listed.ebayUrl) menu += '<a role="menuitem" href="' + E(listed.ebayUrl) + '" target="_blank" rel="noopener noreferrer">Open eBay listing</a>';
  if (listed.carousellUrl) menu += '<a role="menuitem" href="' + E(listed.carousellUrl) + '" target="_blank" rel="noopener noreferrer">Open Carousell listing</a>';
  var pcUrl = kjrPriceChartingUrl(item); // singles and slabs alike, '' only for a row with no name to search for
  if (pcUrl) menu += '<a role="menuitem" href="' + E(pcUrl) + '" target="_blank" rel="noopener noreferrer">Check on PriceCharting</a>';
  if (!sold) {
    var rf = kjrInspectRefreshInfo(table, item);
    menu += '<button type="button" role="menuitem" data-insp-act="refresh"' + (rf.ok ? '' : ' aria-disabled="true" title="' + E(rf.why) + '"') + '>Refresh price</button>';
  }
  menu += '<div class="kjr-rowmenu-sep" role="separator"></div><button type="button" role="menuitem" class="is-danger" data-insp-act="delete">Delete</button>';
  var actions = '<div class="kjr-insp-actions">' +
    '<button type="button" class="kjr-insp-primary" data-insp-act="status">' + (sold ? 'Mark as available' : 'Mark as sold') + '</button>' +
    '<div class="kjr-insp-row">' +
      (sold ? '' : '<button type="button" class="kjr-insp-btn" data-insp-act="listing">Generate listing</button>') +
      '<button type="button" class="kjr-insp-btn" data-insp-act="edit">Edit</button>' +
      '<button type="button" class="kjr-more kjr-insp-more" data-insp-act="more" aria-label="More actions for ' + E(name) + '" aria-haspopup="menu" aria-expanded="false" title="More actions">' + KJR_MORE_ICON + '</button>' +
      '<div class="kjr-rowmenu" role="menu" aria-label="More actions for ' + E(name) + '" hidden>' + menu + '</div>' +
    '</div></div>';

  return top + kjrInspectArtHtml(table, item, sold) + head + value + hold + details + actions;
}

// ── State and the page

function kjrInspectFind(table, id) {
  var rows = (typeof DB !== 'undefined' && DB && DB[table]) || [];
  var key = String(id);
  for (var i = 0; i < rows.length; i++) { if (rows[i] && String(rows[i].id) === key) return rows[i]; }
  return null;
}
function kjrInspectMode() {
  try { if (window.matchMedia && window.matchMedia(KJR_INSP_MQ).matches) return 'sheet'; } catch (e) { /* no media query support */ }
  return 'panel';
}
function kjrInspectHost() {
  var st = _kjrInsp;
  return st ? document.getElementById(st.mode === 'sheet' ? 'kjr-insp-sheet-body' : 'kjr-insp-body') : null;
}
function kjrInspectCurrentPage(table) {
  var el = typeof document.querySelector === 'function' ? document.querySelector('.page.active') : null;
  var id = el && el.id ? String(el.id).replace(/^page-/, '') : '';
  return id || (table === 'slabs' ? 'slabs' : 'inventory');
}
// The order to step through: an explicit list (the Overview passes [{table, id}] for the tiles it drew, or bare ids
// for the card's own table) stays as given, otherwise the list's own order from the last redraw.
function kjrInspectOrderFrom(table, id, opt) {
  var out = [];
  var add = function (t, i) { if ((t === 'singles' || t === 'slabs') && i != null) out.push({ t: t, id: i }); };
  var src = 'list';
  if (Array.isArray(opt)) {
    src = 'fixed';
    opt.forEach(function (e) { if (e && typeof e === 'object') add(e.table || e.t || table, e.id); else add(table, e); });
  } else {
    var live = typeof _kjrInspectOrder === 'object' && _kjrInspectOrder && _kjrInspectOrder[table];
    (live || []).forEach(function (i) { add(table, i); });
  }
  var here = table + '|' + String(id);
  var found = out.some(function (e) { return e.t + '|' + String(e.id) === here; });
  return { order: found ? out : [{ t: table, id: id }], src: src };
}
// The order now: rows that no longer exist are dropped, and a list-driven order follows the list while the card is
// still in it (a card that left the list, sold or filtered out, keeps the order it had, so stepping stays steady).
function kjrInspectOrderNow(st) {
  if (st.src === 'list') {
    var live = typeof _kjrInspectOrder === 'object' && _kjrInspectOrder && _kjrInspectOrder[st.table];
    if (live && live.some(function (i) { return String(i) === String(st.id); })) {
      st.order = live.map(function (i) { return { t: st.table, id: i }; });
    }
  }
  var out = [], seen = {};
  (st.order || []).forEach(function (e) {
    var row = e && kjrInspectFind(e.t, e.id);
    if (!row) return;
    var key = e.t + '|' + String(row.id);
    if (seen[key]) return;
    seen[key] = 1;
    out.push({ t: e.t, id: row.id });
  });
  if (!seen[st.table + '|' + String(st.id)]) out = [{ t: st.table, id: st.id }];
  st.order = out;
  return out;
}
function kjrInspectPosition(order, table, id) {
  for (var i = 0; i < order.length; i++) { if (order[i].t === table && String(order[i].id) === String(id)) return i; }
  return -1;
}
function kjrInspectClearHost(bodyId, liveId) {
  var body = document.getElementById(bodyId);
  if (body) { body.innerHTML = ''; body._kjrInspHtml = ''; body._kjrInspCard = ''; }
  var live = document.getElementById(liveId);
  if (live) live.textContent = '';
}
function kjrInspectControl(host, key) {
  if (!host || typeof host.querySelectorAll !== 'function') return null;
  var list = host.querySelectorAll('[data-insp-act]');
  for (var i = 0; i < list.length; i++) { if (list[i].getAttribute('data-insp-act') === key) return list[i]; }
  return null;
}
function kjrInspectFocusEl(el) {
  if (!el || typeof el.focus !== 'function') return false;
  try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { return false; } }
  return true;
}
// Focus goes back to the control that had it (the panel is redrawn from scratch). A control that cannot take focus,
// disabled at the end of the list or inside the closed "…" menu, hands it to its neighbour, then to the title.
function kjrInspectFocusKey(host, key) {
  var tries = key === 'next' ? ['next', 'prev'] : (key === 'prev' ? ['prev', 'next'] : [key]);
  for (var i = 0; i < tries.length; i++) {
    var el = kjrInspectControl(host, tries[i]);
    var inMenu = el && typeof el.closest === 'function' && el.closest('.kjr-rowmenu');
    if (el && !el.disabled && !inMenu && kjrInspectFocusEl(el)) return true;
  }
  if (key === 'refresh' || key === 'delete') { if (kjrInspectFocusEl(kjrInspectControl(host, 'more'))) return true; }
  return kjrInspectFocusEl(typeof host.querySelector === 'function' ? host.querySelector('#kjr-insp-title') : null);
}
function kjrInspectFocusTitle() {
  kjrInspectFocusEl(document.getElementById('kjr-insp-title'));
}
// Draw the card into the host. Unchanged markup for the same card leaves the page alone (focus, scroll, the image),
// a changed one keeps keyboard focus on the same control and, for the same card, the scroll position.
function kjrInspectRender() {
  var st = _kjrInsp;
  if (!st) return false;
  var host = kjrInspectHost();
  var item = kjrInspectFind(st.table, st.id);
  if (!host || !item) return false;
  var order = kjrInspectOrderNow(st);
  var at = Math.max(0, kjrInspectPosition(order, st.table, item.id));
  var html = kjrInspectHtml(st.table, item, { n: at + 1, total: order.length, hasPrev: at > 0, hasNext: at < order.length - 1, now: Date.now() });
  var cardKey = st.table + '|' + String(item.id);
  var changedCard = host._kjrInspCard !== cardKey;
  if (host._kjrInspHtml === html && !changedCard) return true;
  var key = '';
  try {
    var ae = document.activeElement;
    if (ae && ae !== host && typeof host.contains === 'function' && host.contains(ae) && typeof ae.closest === 'function') {
      var holder = ae.closest('[data-insp-act]');
      if (holder) key = holder.getAttribute('data-insp-act') || '';
    }
  } catch (e) { key = ''; }
  var scroll = changedCard ? 0 : (host.scrollTop || 0);
  host.innerHTML = html;
  host._kjrInspHtml = html;
  host._kjrInspCard = cardKey;
  host.scrollTop = scroll;
  if (key) kjrInspectFocusKey(host, key);
  if (typeof kjrObserveCardImages === 'function') kjrObserveCardImages(host, 'inspector');
  if (changedCard) {
    var live = document.getElementById(st.mode === 'sheet' ? 'kjr-insp-sheet-live' : 'kjr-insp-live');
    if (live) live.textContent = 'Card ' + (at + 1) + ' of ' + order.length + ', ' + String(item.name || '');
  }
  return true;
}
// The highlight on the inspected row, tile or mover: is-inspected, separate from the bulk selection. It is cleared
// everywhere first and reapplied by data-id, so every redraw can call this.
function kjrInspectMark() {
  if (typeof document.querySelectorAll !== 'function') return;
  var old = document.querySelectorAll('.is-inspected');
  for (var i = 0; i < old.length; i++) old[i].classList.remove('is-inspected');
  var st = _kjrInsp;
  if (!st) return;
  var want = String(st.id);
  (KJR_INSP_ZONES[st.table] || []).forEach(function (zoneId) {
    var zone = document.getElementById(zoneId);
    if (!zone || typeof zone.querySelectorAll !== 'function') return;
    var els = zone.querySelectorAll('[data-id]');
    for (var j = 0; j < els.length; j++) { if (els[j].getAttribute('data-id') === want) els[j].classList.add('is-inspected'); }
  });
  ['dash-top', 'dash-movers'].forEach(function (zoneId) {
    var zone = document.getElementById(zoneId);
    if (!zone || typeof zone.querySelectorAll !== 'function') return;
    var els = zone.querySelectorAll('[data-ov-act="edit"]');
    for (var j = 0; j < els.length; j++) {
      if (els[j].getAttribute('data-table') !== st.table || els[j].getAttribute('data-id') !== want) continue;
      var tile = typeof els[j].querySelector === 'function' ? els[j].querySelector('.kjr-tile') : null;
      (tile || els[j]).classList.add('is-inspected');
    }
  });
}
// After a step, bring the highlighted row or tile into view if it is off screen (the split view keeps the list visible).
function kjrInspectReveal() {
  if (typeof document.querySelectorAll !== 'function') return;
  var els = document.querySelectorAll('.is-inspected');
  var reduce = false;
  try { reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduce = false; }
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    if (el.offsetParent === null || typeof el.scrollIntoView !== 'function') continue; // on a hidden page
    try { el.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' }); } catch (e2) { /* scrolling is a nicety */ }
    break;
  }
}
// Where focus goes when the inspector closes: the thing that opened it, else the same card's name button or tile.
function kjrInspectFocusBack(st) {
  var el = st.trigger;
  if (!el || el.isConnected === false) {
    el = null;
    var want = String(st.id);
    (KJR_INSP_ZONES[st.table] || []).concat(['dash-top', 'dash-movers']).some(function (zoneId) {
      var zone = document.getElementById(zoneId);
      if (!zone || typeof zone.querySelectorAll !== 'function') return false;
      var els = zone.querySelectorAll('[data-id]');
      for (var j = 0; j < els.length; j++) {
        if (els[j].getAttribute('data-id') !== want) continue;
        el = typeof els[j].querySelector === 'function' && els[j].querySelector('.kjr-name-btn, button') || (els[j].tagName === 'BUTTON' ? els[j] : null);
        if (el) return true;
      }
      return false;
    });
  }
  return kjrInspectFocusEl(el);
}
// Opens the inspector on a row, or moves an open one to it. opts: { trigger (where focus returns to on close),
// order (see kjrInspectOrderFrom) }. A card that is not in the collection any more says so and opens nothing.
function kjrInspect(table, id, opts) {
  opts = opts || {};
  if (table !== 'singles' && table !== 'slabs') return false;
  var item = kjrInspectFind(table, id);
  if (!item) { if (typeof toast === 'function') toast('That card is no longer in your collection'); return false; }
  if (typeof _kjrDealerPreviewOnly === 'function' && _kjrDealerPreviewOnly()) return false;
  var mode = kjrInspectMode();
  var sheet = document.getElementById('kjr-insp-sheet');
  var panel = document.getElementById('kjr-inspector');
  if (!(mode === 'sheet' ? sheet : panel)) return false;
  var o = kjrInspectOrderFrom(table, item.id, opts.order);
  var ae = document.activeElement;
  var trigger = opts.trigger || (ae && ae !== document.body ? ae : null);
  var st = _kjrInsp;
  if (st) {
    // already open: move to this card and keep the host. The latest opener is where focus goes back to.
    if (st.mode !== mode) kjrInspectRehost();
    st.table = table; st.id = item.id; st.order = o.order; st.src = o.src; st.deleting = null;
    if (trigger) st.trigger = trigger;
    kjrInspectRender();
    kjrInspectMark();
    kjrInspectFocusTitle();
    return true;
  }
  st = _kjrInsp = { table: table, id: item.id, order: o.order, src: o.src, trigger: trigger, mode: mode, page: kjrInspectCurrentPage(table), deleting: null, zone: 'insp', focusKey: '' };
  kjrInspectShowHost(st);
  kjrInspectRender();
  kjrInspectMark();
  kjrInspectFocusTitle();
  return true;
}
// Brings the host for st.mode up: the sheet through kjrModalCtrl, the panel by un-hiding it and flagging the body so
// the page makes room for it (styles.css, 1280px and wider).
function kjrInspectShowHost(st) {
  if (st.mode === 'sheet') {
    var dlg = document.getElementById('kjr-insp-sheet');
    if (dlg) kjrModalCtrl.open(dlg, { trigger: st.trigger, onClose: kjrInspectSheetClosed });
  } else {
    var aside = document.getElementById('kjr-inspector');
    if (aside) aside.hidden = false;
    document.body.classList.add('kjr-insp-open');
  }
}
// The sheet was closed by Esc, a tap outside, the Back button or the controller. The state goes, the controller has
// already done the rest.
function kjrInspectSheetClosed() {
  var st = _kjrInsp;
  if (!st || st.rehosting || st.closing) return;
  kjrInspectClose({ fromDialog: true });
}
function kjrInspectClose(o) {
  o = o || {};
  var st = _kjrInsp;
  if (!st) return false;
  st.closing = true;
  _kjrInsp = null;
  if (st.mode === 'sheet') {
    var dlg = document.getElementById('kjr-insp-sheet');
    kjrInspectClearHost('kjr-insp-sheet-body', 'kjr-insp-sheet-live');
    if (!o.fromDialog && dlg && dlg.open) kjrModalCtrl.close(dlg, true); // the controller puts focus back on the trigger
  } else {
    var aside = document.getElementById('kjr-inspector');
    if (aside) aside.hidden = true;
    kjrInspectClearHost('kjr-insp-body', 'kjr-insp-live');
    document.body.classList.remove('kjr-insp-open');
  }
  kjrInspectMark();
  try { if (typeof _kjrImgIO === 'object' && _kjrImgIO.inspector) _kjrImgIO.inspector.disconnect(); } catch (e) { /* the observer is already gone */ }
  if (!o.noFocus) {
    if (st.mode === 'sheet') {
      // the controller restores focus a frame later, this only steps in when the trigger has left the page
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { if (!document.activeElement || document.activeElement === document.body) kjrInspectFocusBack(st); });
    } else {
      kjrInspectFocusBack(st);
    }
  }
  return true;
}
// A resize across 900px moves the open card to the other host.
function kjrInspectRehost() {
  var st = _kjrInsp;
  if (!st) return;
  var mode = kjrInspectMode();
  if (mode === st.mode) return;
  st.rehosting = true;
  try {
    if (st.mode === 'sheet') {
      var dlg = document.getElementById('kjr-insp-sheet');
      kjrInspectClearHost('kjr-insp-sheet-body', 'kjr-insp-sheet-live');
      if (dlg && dlg.open) kjrModalCtrl.close(dlg, true);
    } else {
      var aside = document.getElementById('kjr-inspector');
      if (aside) aside.hidden = true;
      kjrInspectClearHost('kjr-insp-body', 'kjr-insp-live');
      document.body.classList.remove('kjr-insp-open');
    }
    st.mode = mode;
    kjrInspectShowHost(st);
  } finally { st.rehosting = false; }
  kjrInspectRender();
  kjrInspectMark();
  kjrInspectFocusTitle();
}
// Called after every Singles, Slabs or Overview redraw and after every dialog close: find the card by id again.
// A card that is gone closes the panel with a note (silently when the panel's own Delete just removed it), a card
// that became Sold is drawn as Sold, anything else is redrawn only if its markup changed.
function kjrInspectRefresh() {
  var st = _kjrInsp;
  if (!st || st.rehosting) return false;
  var item = kjrInspectFind(st.table, st.id);
  if (!item) {
    var own = st.deleting && st.deleting.table === st.table && String(st.deleting.id) === String(st.id);
    kjrInspectClose({ noFocus: true });
    if (!own && typeof toast === 'function') toast('That card is no longer in your collection');
    return false;
  }
  st.id = item.id;
  kjrInspectRender();
  kjrInspectMark();
  return true;
}
function kjrInspectOnPage(name) {
  var st = _kjrInsp;
  if (st && name !== st.page) kjrInspectClose({ noFocus: true });
}
function kjrInspectStep(delta) {
  var st = _kjrInsp;
  if (!st) return false;
  var order = kjrInspectOrderNow(st);
  var at = kjrInspectPosition(order, st.table, st.id);
  var to = at + delta;
  if (at < 0 || to < 0 || to >= order.length) return false;
  var next = kjrInspectFind(order[to].t, order[to].id);
  if (!next) return false;
  st.table = order[to].t;
  st.id = next.id;
  st.deleting = null;
  kjrInspectRender();
  kjrInspectMark();
  kjrInspectReveal();
  return true;
}

// ── Actions. Each one hands over to the function the list already uses.
function kjrInspectRun(promise) {
  if (promise && typeof promise.then === 'function') {
    promise.then(null, function (err) {
      console.error('[inspector] action failed:', err);
      if (typeof toastError === 'function') toastError('That did not complete. Try again.');
    });
  }
}
function kjrInspectAct(act, st, item) {
  var table = st.table, id = item.id;
  try {
    if (act === 'status') {
      kjrInspectRun(markStatus(table, id, String(item.status || 'Available') === 'Sold' ? 'Available' : 'Sold'));
    } else if (act === 'listing') {
      kjrInspectClose({ noFocus: true }); // the workspace is another page
      openListingFor(table, id);
    } else if (act === 'edit') {
      if (table === 'slabs') openEditSlab(id); else openEditSingle(id);
    } else if (act === 'hold-accept' || act === 'hold-reject') {
      // The sheet's own Accept and Reject (app.js), so the write, the undo snapshot, the changelog line, the upload and the toast are the
      // same. They redraw Singles or Slabs and the Overview, and renderSingles and renderSlabs end by redrawing this panel (kjrInspectRefresh),
      // so the price block is gone and the value is the new one by the time they return.
      kjrInspectRun((act === 'hold-accept' ? kjrPriceHoldAccept : kjrPriceHoldReject)(table, id));
    } else if (act === 'hold-review') {
      kjrPriceHoldsOpen();
    } else if (act === 'refresh') {
      var info = kjrInspectRefreshInfo(table, item);
      if (!info.ok) { if (typeof toast === 'function') toast(info.why); return; }
      if (kjrInspectAct.busy) return;
      kjrInspectAct.busy = true;
      var done = function () { kjrInspectAct.busy = false; kjrInspectRefresh(); };
      kjrInspectRun(Promise.resolve(refreshPrice(id, table)).then(done, function (err) { done(); throw err; }));
    } else if (act === 'delete') {
      st.deleting = { table: table, id: id };
      var clear = function () { if (_kjrInsp) _kjrInsp.deleting = null; };
      kjrInspectRun(Promise.resolve(deleteItem(id, table)).then(function () {
        if (_kjrInsp && _kjrInsp.deleting) kjrInspectRefresh(); // the row is gone, this closes the panel
        clear();
      }, function (err) { clear(); throw err; }));
    }
  } catch (err) {
    console.error('[inspector] action failed:', err);
    if (typeof toastError === 'function') toastError('That did not complete. Try again.');
  }
}
function kjrInspectOnClick(e) {
  var st = _kjrInsp;
  var t = e && e.target;
  if (!st || !t || typeof t.closest !== 'function') return;
  var b = t.closest('[data-insp-act]');
  if (!b || b.disabled) return;
  var act = b.getAttribute('data-insp-act');
  if (act === 'prev') { kjrInspectStep(-1); return; }
  if (act === 'next') { kjrInspectStep(1); return; }
  if (act === 'close') { kjrInspectClose(); return; }
  if (act === 'more') return; // opened by the row menu controller
  if (b.getAttribute('aria-disabled') === 'true' && act === 'refresh') {
    var why = b.getAttribute('title');
    if (why && typeof toast === 'function') toast(why);
    return;
  }
  var item = kjrInspectFind(st.table, st.id);
  if (!item) { kjrInspectRefresh(); return; }
  kjrInspectAct(act, st, item);
}

// ── Keyboard and focus
function kjrInspectInField(el) {
  if (!el) return false;
  var tag = String(el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
}
// Is something else using the keyboard: the "…" menu, a nav dropdown, the Sentry drawer or any dialog but our own sheet.
function kjrInspectBlocked() {
  if (typeof kjrRowMenuCurrent === 'function' && kjrRowMenuCurrent()) return true;
  if (typeof document.querySelector === 'function' && document.querySelector('.nav-dd.open')) return true;
  var drawer = document.getElementById('sentry-drawer');
  if (drawer && drawer.classList && drawer.classList.contains('open')) return true;
  var dialogs = typeof document.querySelectorAll === 'function' ? document.querySelectorAll('dialog[open]') : [];
  for (var i = 0; i < dialogs.length; i++) { if (dialogs[i].id !== 'kjr-insp-sheet') return true; }
  return false;
}
// Esc closes the panel, the arrow keys and j / k step through the order. Capture phase, so it sees the page as it was
// before the other Esc handlers (the "…" menu, the nav dropdown) closed anything.
function kjrInspectOnKey(e) {
  var st = _kjrInsp;
  if (!st || !e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  var k = e.key;
  var step = k === 'ArrowDown' || k === 'j' ? 1 : (k === 'ArrowUp' || k === 'k' ? -1 : 0);
  if (k !== 'Escape' && !step) return;
  var target = e.target || document.activeElement;
  if (kjrInspectInField(target) || kjrInspectBlocked()) return;
  if (step && target && typeof target.closest === 'function' && target.closest('.kjr-more')) return; // the arrows open its menu
  if (k === 'Escape') {
    if (st.mode === 'sheet') return; // the dialog's own Esc closes it
    e.preventDefault();
    kjrInspectClose();
    return;
  }
  e.preventDefault();
  kjrInspectStep(step);
}
// Which side of the page has focus, and which control inside the panel had it last. A dialog the panel opens (Edit,
// Quick Sale) returns focus to its trigger, and the redraw that follows a save or a sale replaces that trigger, so
// kjrInspectSettleFocus puts focus back on the matching control.
function kjrInspectOnFocusIn(e) {
  var st = _kjrInsp;
  var t = e && e.target;
  if (!st || !t) return;
  var host = kjrInspectHost();
  if (host && typeof host.contains === 'function' && host.contains(t)) {
    st.zone = 'insp';
    var h = typeof t.closest === 'function' ? t.closest('[data-insp-act]') : null;
    if (h) st.focusKey = h.getAttribute('data-insp-act') || '';
  } else if (typeof t.closest === 'function' && !t.closest('dialog')) {
    st.zone = 'page';
  }
}
function kjrInspectSettleFocus() {
  var st = _kjrInsp;
  if (!st || st.zone !== 'insp' || !st.focusKey) return;
  var again = function () {
    if (_kjrInsp !== st) return;
    var ae = document.activeElement;
    if (ae && ae !== document.body && ae.isConnected !== false) return; // focus is somewhere real, leave it
    var host = kjrInspectHost();
    if (host) kjrInspectFocusKey(host, st.focusKey);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { requestAnimationFrame(again); });
  else again();
}
// Any dialog closing (an edit saved, a sale confirmed, a delete confirmed) redraws the panel from the data. 'close'
// does not bubble, so this listener is on the capture phase.
function kjrInspectOnDialogClose(e) {
  var st = _kjrInsp;
  if (!st) return;
  if (e && e.target && e.target.id === 'kjr-insp-sheet') return; // the sheet itself, kjrInspectSheetClosed has it
  kjrInspectRefresh();
  kjrInspectSettleFocus();
}

// ── Row click on Singles and Slabs (desktop and tablet). One delegated listener per tbody, none per row. Clicks on
// controls, links and labels, on the checkbox and actions cells and on a text selection are left alone. A phone in the
// compact card view is handled by kjrCompactTapClick (app.js) instead, so one click never opens twice.
function kjrInspectHasSelection() {
  try {
    var s = window.getSelection && window.getSelection();
    return !!(s && !s.isCollapsed && String(s).length > 0);
  } catch (e) { return false; }
}
function kjrRowClick(table, e) {
  var t = e && e.target;
  if (!t || typeof t.closest !== 'function') return false;
  if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (typeof _kjrCompactTap === 'function' && _kjrCompactTap()) return false;
  var control = t.closest('input,select,textarea,a,label,button');
  if (control && !(control.classList && control.classList.contains('kjr-name-btn'))) return false;
  var cell = t.closest('td');
  var colKey = cell && typeof cell.getAttribute === 'function' ? cell.getAttribute('data-col-key') : '';
  if (colKey === '_cb' || colKey === 'actions') return false;
  if (kjrInspectHasSelection()) return false;
  var tr = t.closest('tr');
  var rowId = tr && typeof tr.getAttribute === 'function' ? tr.getAttribute('data-id') : null;
  if (rowId == null || rowId === '') return false; // the empty-state row has no id
  var row = kjrInspectFind(table, rowId);
  if (!row) return false;
  return kjrInspect(table, row.id, { trigger: (typeof tr.querySelector === 'function' && tr.querySelector('.kjr-name-btn')) || tr });
}
function kjrInspectBindRows() {
  [['singles', 'singles-body'], ['singles', 'singles-sold-body'], ['slabs', 'slabs-body'], ['slabs', 'slabs-sold-body']].forEach(function (p) {
    var tbody = document.getElementById(p[1]);
    if (!tbody || tbody._kjrRowBound) return;
    tbody._kjrRowBound = true;
    tbody.addEventListener('click', function (e) { kjrRowClick(p[0], e); });
  });
  // The phone Holdings rows (v3.73) are buttons in two containers per list, one delegated listener on each, the same way.
  [['singles', 'singles-cards'], ['singles', 'singles-sold-cards'], ['slabs', 'slabs-cards'], ['slabs', 'slabs-sold-cards']].forEach(function (p) {
    var box = document.getElementById(p[1]);
    if (!box || box._kjrHoldBound) return;
    box._kjrHoldBound = true;
    box.addEventListener('click', function (e) { kjrHoldClick(p[0], e); });
  });
}

(function kjrInspectInstall() {
  if (typeof document === 'undefined') return;
  ['kjr-inspector', 'kjr-insp-sheet'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el && !el._kjrInspBound) { el._kjrInspBound = true; el.addEventListener('click', kjrInspectOnClick); }
  });
  document.addEventListener('keydown', kjrInspectOnKey, true);
  document.addEventListener('focusin', kjrInspectOnFocusIn, true);
  document.addEventListener('close', kjrInspectOnDialogClose, true);
  try {
    var mq = window.matchMedia(KJR_INSP_MQ);
    var onChange = function () { kjrInspectRehost(); };
    if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (mq && typeof mq.addListener === 'function') mq.addListener(onChange);
  } catch (e) { /* no media query support, the host is picked each time it opens */ }
  kjrInspectBindRows();
})();

/* ===== Launch intro (v3.25) =====
   Self-contained IIFE, does not touch app.js. Plays a Three.js booster-pack
   rip on every launch while initDB() and cloud sync run behind it (never
   blocks the app). The #intro div and its critical inline style (index.html)
   plus the CSS in styles.css are the fallback greeting on their own -
   everything below is a progressive enhancement over that, and any failure
   here just falls back to the CSS layer already on screen.
   Choreography: a procedural Kujira booster pack (brand-toned canvas
   textures, never a real Pokemon pack design) floats centre frame, bobs and
   tilts to the pointer, then squeezes as if gripped (anticipation). Its
   crimped top strip tears off with a burst of foil motes and the body
   drops/fades (rip). Six cards launch out of the pack mouth on staggered
   tumbling arcs, two or three passing close by the camera, and settle around
   the frame (burst). The pool is the union of FEATURED_CARDS and any DB
   record with a tcgdexId (deduped), Fisher-Yates shuffled every load so the
   draw is different every reload - a smaller pool pads with procedural holo
   backs. The most valuable of the six drawn cards is always placed last so
   it eases to centre, holds at a readable scale with a glow pulse, while the
   other five drift softly around it (hit). Everything then fades into the
   fog around the same whale-icon outro as before (icon alone, 70% of frame
   width, camera frozen throughout - it never moves in this composition -
   no text), then the overlay dissolves into the app.
   Kill-switch order: settings toggle off, prefers-reduced-motion, no WebGL,
   three.js import failure. A kill-switched run shows the CSS greeting (the
   whale icon fades in for this path only) for about 1.2s then dissolves.
   First paint is decoupled from the network (redesigned v3.30): the six card
   picks are chosen SYNCHRONOUSLY from the local draw pool (ids, prices, the hit
   slot - all known without a fetch), the scene renders its first frame with all
   six cards showing the procedural holo back, and the real card art is fetched
   in the background AFTER rendering has started. Each card cross-fades from its
   holo-back placeholder to its real texture the instant that card's OWN fetch
   resolves, whenever that happens relative to the choreography (before, during,
   or after its reveal beat). A card whose fetch never resolves (slow network,
   TCGdex down) simply keeps its holo back for the whole run - it never blocks
   the scene from existing. The only hard prerequisite for first paint is the
   three.js import itself (you cannot render WebGL without the library) plus the
   whale mark, which is same-origin and SW-precached (a bounded local load, not
   external API latency). Uncontrolled TCGdex latency can no longer delay first
   paint or block the app, which was the whole v3.28/v3.29 failure class.
   Hard ceiling (v3.30): a 5s bootstrap deadline force-removes a hung load before
   the scene even starts - now covering ONLY the local three.js import plus the
   synchronous scene build plus the precached whale, no external fetch, so it is
   comfortably slack. Once the scene is running a per-frame heartbeat watchdog
   takes over (unchanged from v3.29), re-armed at the top of every rendered frame
   with one fixed 3s allowance, so as long as the WebGL loop is genuinely still
   producing frames - any pace, even very slow under real main-thread contention
   (concurrent sync/pricing/table work sharing the thread) - it is never killed;
   only a run with NO rendered frame for the whole window is truly stuck. An
   absolute 31s page-load backstop still applies regardless. Pointer movement
   only ever tilts the pack during the anticipation beat, never touches pacing.
   Only a click/tap/keydown ends the intro early, compressing straight to
   the icon fade-in (no pack physics on the skip path) plus a brief hold and
   a short dissolve tail. During the CSS-only phase or asset loading (no
   scene yet) a skip is a flat ~260ms dissolve, same as before.
   Debug: window.__introDebug.info() (safe before and after teardown) and
   .iconFit() for the outro QA probe. info().drawnCards is the six card ids
   drawn this run (last = the hit), proof of the per-load randomisation. */
(function () {
  var INTRO_KEY = 'kujira_intro_enabled';
  var CARD_DRAW_COUNT = 6;
  var ANTICIPATION_DURATION = 1.2; // pack floats, bobs, tilts, then squeezes as if gripped
  var RIP_DURATION = 0.8;          // crimp strip tears away, foil burst, pack body drops/fades
  var BURST_DURATION = 2.2;        // six cards launch, staggered ~0.35s apart, tumble and settle
  var HIT_HOLD_DURATION = 1.0;     // the most valuable card eases to centre and holds
  var T_ANT_END = ANTICIPATION_DURATION;
  var T_RIP_END = T_ANT_END + RIP_DURATION;
  var T_BURST_END = T_RIP_END + BURST_DURATION;
  var PACK_DURATION = T_BURST_END + HIT_HOLD_DURATION; // outro begins here (~5.2s), single source of truth
  var CARD_STAGGER = 0.35;
  // Burst-energy fix (v3.25 round 2): the pack body used to vanish the instant burst began (before
  // even the first card had visibly launched), so the cards read as appearing from nothing. It now
  // stays visible, tilting and dropping, at least through the 4th card's launch (3*CARD_STAGGER) plus
  // a bit more margin, then fades quickly rather than lingering stale into the hit beat.
  var PACK_BODY_HOLD_UNTIL = 4 * CARD_STAGGER; // seconds after T_RIP_END
  var PACK_BODY_FADE_TAIL = 0.4;
  var CARD_FLIGHT_DURATION = 1.05;
  var REVEAL_FADE = 0.45;          // seconds to cross-fade a card's real texture in over its holo-back placeholder once its own background fetch resolves
  var HIT_EASE_DURATION = 0.4;     // of the HIT_HOLD_DURATION budget, the rest is pure hold+pulse
  var FOIL_LIFE = 0.6;
  var OUTRO_FADE_DURATION = 1.2;   // natural: everything eases to nothing as the icon fades in
  var OUTRO_HOLD_DURATION = 0.9;   // natural hold on the icon before the overlay dissolve
  var OUTRO_FADE_ACCEL = 0.25;     // compressed icon fade-in for a click-triggered skip
  var OUTRO_HOLD_ACCEL = 0.1;      // compressed hold for a click-triggered skip
  var ICON_DEPTH = 7;              // world units ahead of the frozen camera the outro icon plane sits at
  var ICON_TARGET_FRAC = 0.7;      // target on-screen width as a fraction of frame width (spec: 65-75%) -
  // solved directly from ICON_DEPTH + the camera's vertical FOV/aspect, so the frame fraction holds across
  // desktop and mobile without a separate aspect-scale correction (kept from v3.24).
  var CAMERA_Z = 8;                // camera position is fixed for the whole run - nothing moves it, ever
  var PACK_Z = -1;                 // world z the pack floats at (9 units ahead of the fixed camera)
  var HIT_Z = -1;                  // world z the hit card settles at, same depth as the pack
  var PACK_TARGET_FRAC_W = 0.29;   // pack on-screen WIDTH as a fraction of frame width (spec: 28-30%),
  // solved directly against the camera's aspect (same trick as ICON_TARGET_FRAC below) so it holds
  // across desktop and mobile rather than an approximate height-based fraction (v3.25 round 2 fix -
  // the old height-based PACK_TARGET_FRAC_H of 0.28 actually resolved to only ~13% of frame width at
  // desktop's 16:10 aspect, reading as a small pouch rather than a pack worth ripping).
  var HIT_TARGET_FRAC_H = 0.37;    // hit card on-screen height as a fraction of frame height (spec: 35-40%)
  var FOG_NEAR_TARGET = 0.6;  // outro: fog near/far ease toward these tighter distances as the world dissolves
  var FOG_FAR_TARGET = 6;     // (icon material itself is fog:false, so it stays clear while the field is swallowed)
  var KILLSWITCH_FADE_MS = 1200;
  var DISSOLVE_MS = 260;          // flat dissolve (CSS-phase/asset-loading skip, and the natural outro's tail)
  var ACCEL_DISSOLVE_MS = 150;    // tail after an accelerated (click-triggered) outro - nominal sum with the two
  // constants above is 500ms, tuned down from v3.24's 750ms total so real setTimeout/rAF scheduling overhead
  // (observed ~100-140ms across two chained timers in QA) still lands the whole skip inside the spec's 500-650ms.
  // Ceiling scope (v3.30): with the card fetches removed from the pre-first-paint path (they now run in
  // the background and each card cross-fades in on its own resolve - see kjrIntroDrawSlots / the reveal
  // pass in tick), the bootstrap deadline no longer has to budget for any external TCGdex round trip. It
  // now covers ONLY the local three.js dynamic import, the synchronous scene build, and the same-origin
  // SW-precached whale load - all bounded, none network-external - so 5000ms is comfortably slack rather
  // than the tight race it was when a cold ~2.2s asset fetch (times up to twelve, in parallel but still
  // sharing the connection) sat inside this same window. Kept at 5000 deliberately: dropping it lower
  // would only risk killing a legitimately slow FIRST-visit import of the ~600KB vendored three.module.js
  // on a cold cache over slow mobile, for no gain now that uncontrolled API latency is out of this gate.
  var BOOTSTRAP_CEILING_MS = 5000;  // page-load-anchored: force-remove only if the scene never starts (hung import, dead build)
  // Watchdog redesign (v3.29): v3.28's rolling PER-PHASE watchdog (a fresh deadline sized off each
  // phase's own nominal duration, re-armed only at phase transitions) still assumed contention was
  // bounded within a single phase's floor. A real live-site run (~750 rows, concurrent Supabase sync,
  // TCGdex pricing queue, dashboard chart + large-table render, all sharing the main thread with the
  // intro's own WebGL work) blew through the FIRST phase's floor before a single transition ever fired -
  // a fixed per-phase time budget is the wrong tool for an unknown, potentially sustained contention
  // duration. Replaced with a per-frame HEARTBEAT (see kjrIntroArmWatchdog/HEARTBEAT_WINDOW_MS below):
  // re-armed at the top of every tick() frame with one fixed allowance, so a run that is still genuinely
  // rendering - at any pace - can never be killed; only a loop that renders NO frame at all for the
  // whole window is truly stuck.
  var HEARTBEAT_WINDOW_MS = 3000; // per-frame heartbeat allowance. Comfortably longer than any plausible
  // single main-thread stall (contention shows up as a "few hundred ms" synchronous block between
  // frames, per the real failure this fixes) so a merely-slow run always gets re-armed well before this
  // fires, while still catching a genuinely dead rAF loop within a few seconds rather than tens of them.
  var ABSOLUTE_BACKSTOP_MS = 31000; // page-load-anchored, unconditional, last resort. Re-derived v3.30 and
  // deliberately LEFT generous: the per-frame heartbeat is the real guard against main-thread contention
  // now, not this backstop, and the whole escalation was about contention truncating a healthy run - so
  // tightening this would re-introduce exactly the truncation risk we are trying to kill, for no benefit.
  // Bootstrap worst-case (5000, now a bounded local-only gate) + a natural-sequence duration under
  // SUSTAINED heavy real-device contention (23000: the ~7.6s ideal-conditions choreography - PACK_DURATION
  // 5.2s + outro fade/hold 2.1s + dissolve - tripled, grounded in the real v3.28 failure where a single
  // 1.2s phase alone absorbed 3.5s+ of zero-frame stall under genuine contention) + one heartbeat window's
  // grace (3000). This must never be the thing that fires under normal heavy load, only a true last-resort
  // net for an adversarial pile-up or a broken rAF clock.

  // Rest positions for the five non-hit cards, as FRACTIONS of the frame's
  // half-width/half-height at that card's own depth (never raw world units)
  // - the trap this avoids: a fixed x/y tuned at desktop's 16:10 reads fine
  // there but pushes cards off-frame on an iPhone's narrow portrait aspect.
  // Resolved to world units once at scene build against the actual aspect.
  var REST_FRACS = [
    { xf: -0.62, yf: 0.42, z: 1.4 },
    { xf: 0.66, yf: 0.32, z: 2.0 },
    { xf: -0.55, yf: -0.5, z: 0.7 },
    { xf: 0.58, yf: -0.42, z: 1.6 },
    { xf: 0.08, yf: 0.66, z: 2.3 },
    { xf: 0.08, yf: -0.1, z: 1.8 } // index 5 (the hit card) pre-hit rest, near centre-low
  ];
  var CLOSE_INDICES = [1, 3, 4]; // these arc closer to camera mid-flight ("passing close by the camera")
  var CARD_ORBIT_SCALE = 1.3;    // world-unit scale for the five non-hit cards (perspective handles their relative size by depth)

  var introState = 'idle';
  var introKillSwitch = null;
  var _renderer = null, _scene = null, _camera = null, _raf = null;
  var _introTimers = [];
  var _introObjectUrls = [];
  var _onPointerMove = null, _onResize = null;
  var _ending = false;
  var _removed = false;
  var _outroActive = false;
  var _accelerated = false;
  var _outroStart = 0;
  var _introRealCardCount = 0;   // of the six drawn, how many are real cards (a fetch will be attempted), vs procedural padding
  var _introResolvedCardCount = 0; // of the real cards, how many have had their texture fetch resolve and cross-fade in (climbs over the run - progressive-upgrade proof)
  var _introFeaturedCardCount = 0; // of the above, how many came from the fixed FEATURED_CARDS showcase
  var _introDrawnIds = [];       // the six drawn card ids, launch order, last = the hit - randomisation proof
  var _introDrawnPrices = [];    // parallel prices - QA proof the last slot is always the max of the six
  var _introCeilingHit = false;  // true only if HARD_CEILING force-removed the intro rather than a natural/skip dissolve
  var _introIconMesh = null, _introTHREE = null; // exposed to __introDebug.iconFit
  var _introHitCardMesh = null; // exposed to __introDebug.hitFit
  var _introPhaseLog = []; // {state, tMs} per phase transition, scene-relative - QA proof of the actual choreography timing
  var _watchdogTimerId = null;    // the one live rolling watchdog timer, cleared and re-armed at each phase transition
  var _introWatchdogArmCount = 0; // v3.29: now one arm per rendered frame (per-frame heartbeat), so this
  // is roughly frames-rendered * heartbeat-rearms-elsewhere (scene-build arm + skip/dissolve arms are
  // rare extras) - large numbers (dozens to hundreds) are healthy proof the loop kept ticking, not a bug
  var _introStartTime = 0; // performance.now() at kjrIntroMain start - HARD_CEILING and debug info only
  var _sceneStartTime = 0; // performance.now() at the first tick() call - the choreography (anticipation/
  // rip/burst/hit/outro) is measured from HERE, not from page load. Since v3.30 no card fetch is awaited
  // before the first frame (they stream in the background), so this now lands close to page load, but the
  // scene-relative anchor is still correct: it is the moment the first frame actually rendered, whatever the
  // local import/build cost was, so a slow three.js import can never shift the choreography's own timeline.
  var _kjrToastQueue = [];       // queued [msg, dur, isError] while the intro owns the top layer
  var _kjrOrigToast = null;      // the real app.js toast(), captured while intercepted
  var _kjrToastIntercepted = false;

  // ── Toast interception (v3.24, unchanged in v3.25). app.js's #toast is a
  // top-layer popover, it paints above the intro's z-index regardless, so a
  // sync-conflict toast firing mid-boot would show over the overlay.
  // toast/toastError are top-level `function` declarations in app.js (not
  // const), so both files sharing one global scope means reassigning the
  // identifier here is a real, reassignable global rebind, not a shadow -
  // every bare `toast(...)` call anywhere (including toastError's internal
  // call) resolves through it. Deferral, not suppression: nothing is
  // swallowed, it replays the instant the intro tears down. Installed only
  // once kjrIntroMain commits to eventually tearing down (after the "markup
  // missing" bail-out), so an early return there can never leave toast
  // permanently intercepted. ──
  function kjrIntroInterceptToast() {
    if (_kjrToastIntercepted || typeof toast !== 'function') return;
    _kjrOrigToast = toast;
    _kjrToastIntercepted = true;
    window.toast = function (msg, dur, isError) {
      _kjrToastQueue.push([msg, dur, isError]);
      if (_kjrToastQueue.length > 3) _kjrToastQueue.shift(); // newest 3 only, oldest dropped
    };
  }
  function kjrIntroReplayToasts() {
    if (!_kjrToastIntercepted) return;
    var orig = _kjrOrigToast;
    window.toast = orig; // restore first - replayed calls, and any new ones, hit the real toast again
    _kjrToastIntercepted = false;
    _kjrOrigToast = null;
    var queued = _kjrToastQueue.slice();
    _kjrToastQueue.length = 0;
    if (typeof orig !== 'function' || !queued.length) return;
    var delay = 0;
    queued.forEach(function (args) {
      if (delay === 0) orig(args[0], args[1], args[2]);
      else setTimeout(function () { orig(args[0], args[1], args[2]); }, delay);
      delay += (args[2] && args[2] !== 'info') ? 6000 : (typeof args[1] === 'number' ? args[1] : 2800); // mirrors toast()'s own dismiss timing ('info' is the neutral note, no error)
    });
  }

  // ── Settings toggle (index.html onclick="kjrToggleIntroSetting()") ──
  function kjrIntroEnabled() {
    try { return localStorage.getItem(INTRO_KEY) === 'true'; } catch (e) { return false; }
  }
  function kjrApplyIntroToggleIcon(enabled) {
    var on = document.getElementById('intro-icon-on');
    var off = document.getElementById('intro-icon-off');
    if (on) on.style.display = enabled ? '' : 'none';
    if (off) off.style.display = enabled ? 'none' : '';
  }
  window.kjrToggleIntroSetting = function () {
    var next = !kjrIntroEnabled();
    try { localStorage.setItem(INTRO_KEY, next ? 'true' : 'false'); } catch (e) { /* private mode - setting just won't persist */ }
    kjrApplyIntroToggleIcon(next);
  };
  kjrApplyIntroToggleIcon(kjrIntroEnabled());

  // ── Debug hook, always safe to call ──
  window.__introDebug = {
    get state() { return introState; },
    info: function () {
      return {
        state: introState,
        killSwitch: introKillSwitch,
        drawnCards: _introDrawnIds.slice(),
        drawnPrices: _introDrawnPrices.slice(),
        phaseLog: _introPhaseLog.slice(),
        ceilingHit: _introCeilingHit,
        watchdogArmCount: _introWatchdogArmCount,
        sceneStartTime: _sceneStartTime || null,
        outro: _outroActive,
        accelerated: _accelerated,
        realCards: _introRealCardCount,
        resolvedCards: _introResolvedCardCount,
        featuredCards: _introFeaturedCardCount,
        introStartTime: _introStartTime || null,
        cameraZ: _camera ? _camera.position.z : null,
        drawCalls: _renderer ? _renderer.info.render.calls : 0,
        geometries: _renderer ? _renderer.info.memory.geometries : 0,
        textures: _renderer ? _renderer.info.memory.textures : 0,
        removed: _removed
      };
    },
    // QA probe: projects the outro icon plane through the camera to measure its actual
    // on-screen pixel size and position, for the "65-75% of frame width, centred" spec.
    iconFit: function () {
      if (!_camera || !_renderer || !_introTHREE) return null;
      var w = _renderer.domElement.clientWidth, h = _renderer.domElement.clientHeight;
      var icon = kjrIntroProjectBox(_introTHREE, _camera, w, h, _introIconMesh);
      return {
        canvasW: w, canvasH: h, icon: icon,
        iconWidthFrac: icon ? icon.widthPx / w : null,
        iconCenterXFrac: icon ? icon.centerXPx / w : null,
        iconCenterYFrac: icon ? icon.centerYPx / h : null
      };
    },
    // QA probe: same projection for the hit card, for the "35-40% of frame height, centred" spec.
    hitFit: function () {
      if (!_camera || !_renderer || !_introTHREE) return null;
      var w = _renderer.domElement.clientWidth, h = _renderer.domElement.clientHeight;
      var card = kjrIntroProjectBox(_introTHREE, _camera, w, h, _introHitCardMesh);
      return {
        canvasW: w, canvasH: h, card: card,
        cardHeightFrac: card ? card.heightPx / h : null,
        cardCenterXFrac: card ? card.centerXPx / w : null,
        cardCenterYFrac: card ? card.centerYPx / h : null
      };
    }
  };
  // Shared by iconFit/hitFit: projects a plane mesh's geometry corners through the
  // camera to measure its actual on-screen pixel box (scale-aware via matrixWorld).
  function kjrIntroProjectBox(T, camera, w, h, mesh) {
    if (!mesh) return null;
    var hw = mesh.geometry.parameters.width / 2, hh = mesh.geometry.parameters.height / 2;
    var pts = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pts.forEach(function (p) {
      var v = new T.Vector3(p[0], p[1], 0).applyMatrix4(mesh.matrixWorld).project(camera);
      var px = (v.x * 0.5 + 0.5) * w, py = (1 - (v.y * 0.5 + 0.5)) * h;
      minX = Math.min(minX, px); maxX = Math.max(maxX, px);
      minY = Math.min(minY, py); maxY = Math.max(maxY, py);
    });
    return { widthPx: maxX - minX, heightPx: maxY - minY, centerXPx: (minX + maxX) / 2, centerYPx: (minY + maxY) / 2 };
  }

  // ── DB access, for the pack draw pool (real TCGdex scans). DB is declared
  // `let DB = {...}` at the top level of app.js - a classic-script top-level
  // `let` is visible to features.js as the bare identifier (both scripts
  // share one global lexical scope) but is NOT a property of window.
  // window.DB is attempted first per spec, the bare identifier is the real
  // path that actually finds data today. ──
  function kjrIntroDB() {
    if (window.DB && (window.DB.singles || window.DB.slabs)) return window.DB;
    try { if (typeof DB !== 'undefined' && DB) return DB; } catch (e) { /* DB not declared yet - fall through */ }
    return null;
  }

  // ── Featured showcase: Julian's named pieces, pinned to real TCGdex ids
  // resolved ahead of time against the live API (see the v3.21 packet report
  // for the resolution table). Always in the draw pool, English region
  // (every id below is an English print), price treated as high so a
  // featured card always outranks a DB record for the "hit" beat. ──
  var FEATURED_CARDS = [
    'svp-044',    // Charmander, SVP Black Star Promo
    'xyp-XY67a',  // Jirachi, XY Black Star Promo
    'svp-131',    // Kingdra ex, SVP Black Star Promo
    'sv04.5-232', // Mew ex, Paldean Fates, Special Illustration Rare (community nickname "Bubble Mew" - see packet report)
    'xyp-XY121',  // Charizard EX, XY Black Star Promo
    'xyp-XY122',  // Blastoise EX, XY Black Star Promo
    'xyp-XY123',  // Venusaur EX, XY Black Star Promo (same XY1xx promo run as the two above)
    'smp-SM210',  // Moltres & Zapdos & Articuno GX, SM Black Star Promo (stained-glass tag team)
    'sv07-148',   // Squirtle, Stellar Crown, Illustration Rare
    'sv07-143'    // Bulbasaur, Stellar Crown, Illustration Rare
  ];

  // ── Draw pool: union of FEATURED_CARDS and any DB record with a non-empty
  // tcgdexId, deduped by id. Fisher-Yates shuffled every load - this is what
  // makes every reload a different pack. Six are drawn from a random slice
  // of the shuffled order (buffered above six for fetch failures), and
  // whichever of the six has the highest price is moved to the last (hit)
  // slot. Featured cards carry Infinity so they always count as "high". ──
  function kjrIntroBuildDrawPool() {
    var seen = {};
    var pool = [];
    FEATURED_CARDS.forEach(function (id) {
      if (seen[id]) return;
      seen[id] = 1;
      pool.push({ id: id, source: 'featured', price: Infinity });
    });
    var db = kjrIntroDB();
    var dbRecords = [].concat((db && db.singles) || [], (db && db.slabs) || []);
    dbRecords.forEach(function (r) {
      if (!r || !r.tcgdexId || seen[r.tcgdexId]) return;
      seen[r.tcgdexId] = 1;
      // the greeting ranks cards by value: a stale estimate (kjrIsStaleEstimate, v3.85) is not one of the high ones
      var live = typeof kjrLiveMarketPrice === 'function' ? kjrLiveMarketPrice(r) : parseFloat(r.marketPrice);
      pool.push({ id: r.tcgdexId, source: 'db', price: live > 0 ? live : 0, rec: r });
    });
    return pool;
  }
  function kjrShuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }
  // Draw the six slots SYNCHRONOUSLY - no network (v3.30). The pool entries already carry everything the
  // choreography needs to start: id, price, featured flag. The hit (most valuable, launches last) is
  // decided here from those local prices, so it is fixed the instant the scene builds and never depends on
  // whether any art fetch wins its race - a card whose fetch is slow or fails just shows its holo back. The
  // Fisher-Yates shuffle over the union pool then taking the first six is what keeps every reload different.
  function kjrIntroDrawSlots() {
    var pool = kjrShuffle(kjrIntroBuildDrawPool());
    var slots = pool.slice(0, CARD_DRAW_COUNT).map(function (entry) {
      return { id: entry.id, price: entry.price, featured: entry.source === 'featured', procedural: false, entry: entry };
    });
    var procCounter = 0;
    while (slots.length < CARD_DRAW_COUNT) {
      slots.push({ id: 'proc-' + (procCounter++), price: -Infinity, featured: false, procedural: true, entry: null });
    }
    var hitIdx = 0;
    for (var k = 1; k < slots.length; k++) if (slots[k].price > slots[hitIdx].price) hitIdx = k;
    var hit = slots.splice(hitIdx, 1)[0];
    slots.push(hit); // the most valuable of the six always launches last (the hit beat)
    return slots;
  }
  // Fetch a single slot's real card texture in the BACKGROUND, after the scene is already rendering. Runs
  // once per real slot, fully independent of the others - it resolves to a texture (which tick() then
  // cross-fades in over that card's holo back) or to null (the card keeps its holo back for the whole run).
  // No round trip here can ever gate first paint or block the app: the scene already exists before this
  // is even called.
  async function kjrIntroFetchSlotTexture(THREE, slot) {
    var entry = slot.entry;
    if (!entry) return null;
    var lang = entry.source === 'db' && typeof _tcgdexLang === 'function' ? _tcgdexLang(entry.rec.language) : 'en';
    var res = await fetch('https://api.tcgdex.net/v2/' + encodeURIComponent(lang) + '/cards/' + encodeURIComponent(entry.id));
    if (!res.ok) return null;
    var data = await res.json();
    if (!data || !data.image) return null;
    // Card art cache (v3.69): this fetch already returned the image base, keep it for the list thumbnails.
    // Local map only, never a data row. kjrRememberCardImage swallows its own errors.
    if (typeof kjrRememberCardImage === 'function') kjrRememberCardImage(entry.id, data.image, lang, data);
    var objUrl = await kjrIntroCachedImage(data.image + '/high.webp');
    var tex = await kjrIntroLoadTexture(THREE, objUrl);
    return tex || null;
  }

  // ── Brand asset: whale mark alone (same-origin, already SW-precached, no
  // need for the intro-art cache bucket). No wordmark, no text anywhere in
  // the WebGL scene - the icon carries the whole brand beat. Its loaded
  // Image is also reused to draw the pack front's whale mark below. ──
  async function kjrIntroBuildBrand(THREE) {
    return kjrIntroLoadTexture(THREE, './Assets/whale-icon.png');
  }

  // ── Every remote image goes through this cache bucket (match first, put
  // after fetch), never image data in localStorage. ──
  async function kjrIntroCachedImage(url) {
    try {
      var cache = await caches.open('kujira-intro-art');
      var res = await cache.match(url);
      if (!res) {
        var fresh = await fetch(url, { mode: 'cors' });
        if (!fresh || !fresh.ok) return null;
        await cache.put(url, fresh.clone());
        res = fresh;
      }
      var blob = await res.blob();
      var objUrl = URL.createObjectURL(blob);
      _introObjectUrls.push(objUrl);
      return objUrl;
    } catch (e) { return null; }
  }
  function kjrIntroLoadTexture(THREE, objectUrl) {
    return new Promise(function (resolve) {
      if (!objectUrl) { resolve(null); return; }
      var img = new Image();
      img.onload = function () {
        try {
          var tex = new THREE.Texture(img);
          if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
          resolve(tex);
        } catch (e) { resolve(null); }
      };
      img.onerror = function () { resolve(null); };
      img.src = objectUrl;
    });
  }

  function kjrIntroHasWebGL() {
    try {
      var c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { return false; }
  }

  // ── Procedural assets (brand-toned, never the official card back or pack design) ──
  function kjrIntroCardBackTexture(THREE) {
    var w = 256, h = 358;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#241E42'); grad.addColorStop(0.5, '#3A2F6E'); grad.addColorStop(1, '#2E2752');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(139,124,240,0.12)'; ctx.lineWidth = 10;
    for (var i = -h; i < w + h; i += 26) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    var r = 22;
    ctx.strokeStyle = 'rgba(234,231,245,0.5)'; ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(r, 3); ctx.arcTo(w - 3, 3, w - 3, h - 3, r); ctx.arcTo(w - 3, h - 3, 3, h - 3, r);
    ctx.arcTo(3, h - 3, 3, 3, r); ctx.arcTo(3, 3, w - 3, 3, r); ctx.closePath(); ctx.stroke();
    ctx.fillStyle = 'rgba(234,231,245,0.85)';
    ctx.font = '700 26px Geist, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('K', w / 2, h / 2);
    return new THREE.CanvasTexture(c);
  }
  // Pack front: brand gradient, a static faint diagonal foil texture baked in (the genuinely moving
  // sweep is a separate overlay layer, see kjrIntroPackSweepTexture below), whale mark large and
  // centred (drawn from the already-loaded outro icon Image, never re-fetched), a keyline border plus
  // a soft rim highlight - never a real Pokemon pack design.
  function kjrIntroPackFrontTexture(THREE, whaleImg) {
    var w = 512, h = 712;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#12101F'); grad.addColorStop(1, '#2E2752');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(139,124,240,0.1)'; ctx.lineWidth = 20;
    for (var i = -h; i < w + h; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(139,124,240,0.55)'; ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    // Subtle rim highlight, just inside the keyline - a soft pale edge with a little glow so the
    // dark pack silhouette separates from the dark scene background instead of reading as a flat void.
    ctx.save();
    ctx.shadowColor = 'rgba(234,231,245,0.4)'; ctx.shadowBlur = 20;
    ctx.strokeStyle = 'rgba(234,231,245,0.3)'; ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.restore();
    if (whaleImg) {
      try {
        var iw = w * 0.62, ih = iw * (whaleImg.height / whaleImg.width || 1);
        ctx.save();
        ctx.shadowColor = 'rgba(139,124,240,0.65)'; ctx.shadowBlur = 34;
        ctx.drawImage(whaleImg, (w - iw) / 2, (h - ih) / 2, iw, ih);
        ctx.restore();
      } catch (e) { /* whale mark just skipped, gradient/sheen still reads */ }
    }
    return new THREE.CanvasTexture(c);
  }
  function kjrIntroPackBackTexture(THREE) {
    var w = 512, h = 712;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#12101F'); grad.addColorStop(1, '#241E42');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(139,124,240,0.08)'; ctx.lineWidth = 20;
    for (var i = -h; i < w + h; i += 44) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke();
    }
    return new THREE.CanvasTexture(c);
  }
  // Moving holo sweep, layered separately in front of the static branded front face (v3.25 round 2
  // fix - an earlier attempt animated the offset of the WHOLE baked front texture, which dragged the
  // whale mark and border along with it and wrapped into a visible duplicate, a real bug caught in
  // this round's own QA screenshots). A single soft diagonal band on an otherwise transparent canvas,
  // repeat-wrapped and offset-animated in tick(), reads as one clean sheen passing over the pack.
  function kjrIntroPackSweepTexture(THREE) {
    var s = 128;
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, s, s);
    grad.addColorStop(0, 'rgba(139,124,240,0)');
    grad.addColorStop(0.36, 'rgba(139,124,240,0)');
    grad.addColorStop(0.5, 'rgba(180,168,240,0.4)');
    grad.addColorStop(0.64, 'rgba(139,124,240,0)');
    grad.addColorStop(1, 'rgba(139,124,240,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
    return new THREE.CanvasTexture(c);
  }
  function kjrIntroCrimpTexture(THREE) {
    var w = 512, h = 96;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#1c1730'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(139,124,240,0.5)';
    var toothW = 22;
    for (var x = 0; x < w; x += toothW * 2) {
      ctx.beginPath();
      ctx.moveTo(x, h); ctx.lineTo(x + toothW / 2, 0); ctx.lineTo(x + toothW, h);
      ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(234,231,245,0.4)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, h - 3); ctx.lineTo(w, h - 3); ctx.stroke();
    return new THREE.CanvasTexture(c);
  }
  function kjrIntroMoteTexture(THREE) {
    var s = 64;
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var ctx = c.getContext('2d');
    var g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(200,190,255,0.6)'); g.addColorStop(1, 'rgba(139,124,240,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    return new THREE.CanvasTexture(c);
  }
  function kjrIntroGlowTexture(THREE) {
    var s = 128;
    var c = document.createElement('canvas');
    c.width = c.height = s;
    var ctx = c.getContext('2d');
    var g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(139,124,240,0.55)'); g.addColorStop(1, 'rgba(139,124,240,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    return new THREE.CanvasTexture(c);
  }

  function kjrEaseOutCubic(p) { var q = 1 - p; return 1 - q * q * q; }
  function kjrLerp(a, b, k) { return a + (b - a) * k; }
  function kjrClamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

  // ── Per-frame heartbeat watchdog (v3.29). One reusable helper. Armed once before the first frame
  // (covers the scene-build-to-first-frame gap) then re-armed at the TOP of every single tick() frame
  // thereafter, with the same fixed HEARTBEAT_WINDOW_MS allowance every time - not sized off any phase's
  // duration, because a phase's OWN nominal length says nothing about how long real-device contention
  // might delay it. As long as tick() keeps getting called, at any pace, the deadline never arrives; only
  // a loop that stops rendering entirely for the whole window gets caught. Fires the exact same
  // kjrIntroForceRemove teardown path as the old fixed ceiling. ──
  function kjrIntroArmWatchdog(ms) {
    if (_watchdogTimerId) clearTimeout(_watchdogTimerId);
    _watchdogTimerId = setTimeout(function () { _introCeilingHit = true; kjrIntroForceRemove(); }, ms);
    _introTimers.push(_watchdogTimerId);
    _introWatchdogArmCount++;
  }

  // ── Scene build + animate + icon outro. Throws bubble to kjrIntroMain's catch. ──
  async function kjrIntroBuildScene(THREE, stageEl) {
    _introTHREE = THREE; // for __introDebug.iconFit's on-screen projection
    var coarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

    // Card picks are synchronous and local (v3.30) - no fetch, so the scene can build and paint its first
    // frame immediately. Only the whale mark is awaited, and it is same-origin + SW-precached (a bounded
    // local load, not external API latency). The six real card textures are fetched in the background below.
    var drawnSlots = kjrIntroDrawSlots();
    // Guard: a pool smaller than six pads procedural rather than crash (never happens with 10 featured, kept for safety).
    while (drawnSlots.length < CARD_DRAW_COUNT) drawnSlots.push({ id: 'proc-fallback-' + drawnSlots.length, price: -Infinity, featured: false, procedural: true, entry: null });
    _introDrawnIds = drawnSlots.map(function (d) { return d.id; });
    _introDrawnPrices = drawnSlots.map(function (d) { return d.price; }); // QA proof the hit (last slot) is always the max
    _introRealCardCount = drawnSlots.filter(function (d) { return !d.procedural; }).length;
    _introFeaturedCardCount = drawnSlots.filter(function (d) { return d.featured; }).length;

    var whaleTex = await kjrIntroBuildBrand(THREE).catch(function () { return null; });

    if (_ending) return; // user skipped while the whale was loading - do not build anything else

    var scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x12101F, 5, 16);
    var camera = new THREE.PerspectiveCamera(55, Math.max(1, stageEl.clientWidth) / Math.max(1, stageEl.clientHeight), 0.1, 100);
    camera.position.set(0, 0, CAMERA_Z); // fixed for the whole run - the pack and cards move, the camera never does
    var renderer = new THREE.WebGLRenderer({ antialias: !coarsePointer, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(stageEl.clientWidth, stageEl.clientHeight);
    stageEl.appendChild(renderer.domElement);
    _renderer = renderer; _scene = scene; _camera = camera;

    var vFovRad = camera.fov * Math.PI / 180;
    function kjrWorldHalfH(z) { return (CAMERA_Z - z) * Math.tan(vFovRad / 2); }
    function kjrWorldHeightForFrac(frac, z) { return frac * 2 * kjrWorldHalfH(z); }

    // Motes: ambient background dust, unrelated to the pack choreography, kept throughout.
    var moteCount = coarsePointer ? 300 : 600;
    var positions = new Float32Array(moteCount * 3);
    for (var mi = 0; mi < moteCount; mi++) {
      positions[mi * 3] = (Math.random() - 0.5) * 22;
      positions[mi * 3 + 1] = (Math.random() - 0.5) * 14;
      positions[mi * 3 + 2] = 4 - Math.random() * 26;
    }
    var moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    var moteMat = new THREE.PointsMaterial({ size: 0.13, map: kjrIntroMoteTexture(THREE), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, color: 0x8B7CF0, sizeAttenuation: true });
    var motes = new THREE.Points(moteGeo, moteMat);
    scene.add(motes);

    // The pack: puffed box (front/back canvas textures, plain side colour), plus a
    // separate crimped top-strip plane that detaches and rips away independently.
    var whaleImg = whaleTex && whaleTex.image;
    var packFrontTex = kjrIntroPackFrontTexture(THREE, whaleImg);
    var packBackTex = kjrIntroPackBackTexture(THREE);
    // Width-first sizing (PACK_TARGET_FRAC_W), height derived from the pack's own portrait ratio -
    // aspect-scaled via kjrWorldHalfH so the 28-30% frame-width target holds on desktop and mobile alike.
    var packWidth = PACK_TARGET_FRAC_W * 2 * kjrWorldHalfH(PACK_Z) * camera.aspect;
    var packHeight = packWidth / 0.72;
    var packDepth = packHeight * 0.14;
    // fog:false on every pack-body material - v3.25 round 2 fix. The scene fog colour (0x12101F) is
    // literally the pack front texture's own top gradient stop, so at the pack's fogged depth the
    // default fog:true blend was flattening it toward its own darkest tone - the root cause of the
    // "washed-out grey pouch" defect. The outro icon plane already uses this same fog:false trick.
    var sideMat = new THREE.MeshBasicMaterial({ color: 0x1c1730, transparent: true, opacity: 1, fog: false });
    var frontMat = new THREE.MeshBasicMaterial({ map: packFrontTex, transparent: true, opacity: 1, fog: false });
    var backMat = new THREE.MeshBasicMaterial({ map: packBackTex, transparent: true, opacity: 1, fog: false });
    var packBody = new THREE.Mesh(new THREE.BoxGeometry(packWidth, packHeight, packDepth), [sideMat, sideMat, sideMat, sideMat, frontMat, backMat]);
    var packGroup = new THREE.Group();
    packGroup.position.set(0, 0, PACK_Z);
    packGroup.add(packBody);

    // Moving holo sweep overlay - a separate plane just in front of the front face, child of packBody
    // so it inherits the squeeze/tilt/drop for free. Only this texture's offset animates (see tick()).
    var sweepTex = kjrIntroPackSweepTexture(THREE);
    sweepTex.wrapS = THREE.RepeatWrapping;
    var sweepMat = new THREE.MeshBasicMaterial({ map: sweepTex, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    var sweepMesh = new THREE.Mesh(new THREE.PlaneGeometry(packWidth, packHeight), sweepMat);
    sweepMesh.position.set(0, 0, packDepth / 2 + 0.004);
    packBody.add(sweepMesh);

    var crimpHeight = packHeight * 0.16;
    var crimpMat = new THREE.MeshBasicMaterial({ map: kjrIntroCrimpTexture(THREE), transparent: true, opacity: 1, side: THREE.FrontSide, depthWrite: false, fog: false });
    var crimpMesh = new THREE.Mesh(new THREE.PlaneGeometry(packWidth * 1.03, crimpHeight), crimpMat);
    crimpMesh.position.set(0, packHeight / 2 - crimpHeight / 2, packDepth / 2 + 0.01);
    packGroup.add(crimpMesh);
    scene.add(packGroup);

    // Foil burst at the tear line: a small JS-driven Points system, dormant (opacity 0)
    // until the rip triggers it once, then eases out over FOIL_LIFE.
    var foilCount = 70;
    var foilPos = new Float32Array(foilCount * 3);
    var foilVel = new Float32Array(foilCount * 3);
    var foilGeo = new THREE.BufferGeometry();
    foilGeo.setAttribute('position', new THREE.BufferAttribute(foilPos, 3));
    var foilMat = new THREE.PointsMaterial({ size: 0.05, map: kjrIntroMoteTexture(THREE), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, color: 0xEAE7F5, sizeAttenuation: true });
    var foilMotes = new THREE.Points(foilGeo, foilMat);
    scene.add(foilMotes);
    var foilTriggered = false, foilStartT = 0;
    // Re-triggerable burst (v3.25 round 2 burst-energy fix): called once on the rip tear and again on
    // each card's launch, resetting the shared buffer each time so the mote burst persists through the
    // whole burst beat as a series of small energetic puffs timed with the staggered launches, rather
    // than one burst that fades out long before the last cards fly.
    function kjrIntroFoilBurst(originY, originZ, intensity, tNow) {
      foilTriggered = true; foilStartT = tNow;
      for (var fi = 0; fi < foilCount; fi++) {
        foilPos[fi * 3] = (Math.random() - 0.5) * packWidth;
        foilPos[fi * 3 + 1] = originY;
        foilPos[fi * 3 + 2] = originZ;
        foilVel[fi * 3] = (Math.random() - 0.5) * 2.4 * intensity;
        foilVel[fi * 3 + 1] = (0.6 + Math.random() * 1.8) * intensity;
        foilVel[fi * 3 + 2] = (0.4 + Math.random() * 1.2) * intensity;
      }
      foilGeo.attributes.position.needsUpdate = true;
      foilMat.opacity = 1;
    }

    // Six cards drawn this load, resolved to world rest positions (fractional, see REST_FRACS).
    var cardGeo = new THREE.PlaneGeometry(1, 1.4);
    var cardBackTex = kjrIntroCardBackTexture(THREE);
    var hitTargetScale = kjrWorldHeightForFrac(HIT_TARGET_FRAC_H, HIT_Z) / 1.4;
    var glowTex = kjrIntroGlowTexture(THREE);
    var cards = [];
    for (var ci = 0; ci < CARD_DRAW_COUNT; ci++) {
      var slot = drawnSlots[ci];
      // Base layer is ALWAYS the procedural holo back - what the card shows before, or forever without, its
      // real art. Its real front is a separate overlay child (below), cross-faded in only once this card's
      // own background fetch resolves.
      var mat = new THREE.MeshBasicMaterial({ map: cardBackTex, transparent: true, opacity: 0, side: THREE.FrontSide, depthWrite: false, fog: true });
      var mesh = new THREE.Mesh(cardGeo, mat);
      scene.add(mesh);
      // Real-texture overlay: same plane a hair in front, child of the base so it inherits every flight /
      // settle / hit / outro transform for free. Hidden until this card's fetch lands (see reveal pass in tick).
      var frontMat = new THREE.MeshBasicMaterial({ map: cardBackTex, transparent: true, opacity: 0, side: THREE.FrontSide, depthWrite: false, fog: true });
      var frontMesh = new THREE.Mesh(cardGeo, frontMat);
      frontMesh.position.z = 0.002;
      frontMesh.visible = false;
      mesh.add(frontMesh);
      var rf = REST_FRACS[ci];
      cards.push({
        mesh: mesh, mat: mat, slot: slot,
        frontMesh: frontMesh, frontMat: frontMat, realReady: false, revealP: 0,
        isHit: ci === CARD_DRAW_COUNT - 1,
        launchAt: T_RIP_END + ci * CARD_STAGGER,
        startPos: { x: (ci - 2.5) * 0.15, y: packHeight * 0.32, z: PACK_Z + packDepth * 0.6 },
        restPos: { x: rf.xf * kjrWorldHalfH(rf.z) * camera.aspect, y: rf.yf * kjrWorldHalfH(rf.z), z: rf.z },
        closeHump: CLOSE_INDICES.indexOf(ci) !== -1 ? 1.6 : 0,
        arcLift: 0.9 + Math.random() * 0.4,
        spinY: (Math.random() * 2 + 2) * (Math.random() < 0.5 ? -1 : 1),
        spinX: (Math.random() - 0.5) * 2, spinZ: (Math.random() - 0.5) * 2,
        finalTilt: { x: (Math.random() - 0.5) * 0.2, y: (Math.random() - 0.5) * 0.25, z: (Math.random() - 0.5) * 0.15 },
        bobPhase: Math.random() * Math.PI * 2,
        settled: false,
        foilBurstDone: false // triggers a small mote puff the instant this card launches
      });
    }
    var hitCard = cards[CARD_DRAW_COUNT - 1];
    _introHitCardMesh = hitCard.mesh; // exposed to __introDebug.hitFit
    var hitGlowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0x8B7CF0, opacity: 0 });
    var hitGlow = new THREE.Sprite(hitGlowMat);
    scene.add(hitGlow);

    // Outro icon: the whale mark alone, built now (texture already loaded) but sized
    // and positioned only once the outro begins (see kjrIntroBeginOutro/tick below).
    var introIconMesh = null, introIconMat = null, introIconGlow = null, introIconGlowMat = null, iconAspect = 1;
    if (whaleTex) {
      iconAspect = (whaleTex.image && whaleTex.image.width && whaleTex.image.height) ? whaleTex.image.width / whaleTex.image.height : 1;
      introIconMat = new THREE.MeshBasicMaterial({ map: whaleTex, transparent: true, depthWrite: false, fog: false, opacity: 0 });
      introIconMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1 / iconAspect), introIconMat);
      scene.add(introIconMesh);
      introIconGlowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0x8B7CF0, opacity: 0, fog: false });
      introIconGlow = new THREE.Sprite(introIconGlowMat);
      scene.add(introIconGlow);
      _introIconMesh = introIconMesh; // exposed to __introDebug.iconFit
    }

    // ── Animate ──
    var lastT = 0;
    var pointerTX = 0, pointerTY = 0, pointerX = 0, pointerY = 0;
    var canvasFadedIn = false;
    var fogNear0 = scene.fog.near, fogFar0 = scene.fog.far;
    var outroCaptured = false;
    var holdEntered = false;
    var ripTriggered = false, packHidden = false, burstEntered = false;
    var hitCaptured = false, hitStartT = 0;
    var hitStartPos = null, hitStartRot = null, hitStartScale = 1;

    // Pointer movement only ever tilts the pack during anticipation (parallax), it
    // never reaches pacing/timing - only a click (kjrIntroSkip) can affect that, via
    // kjrIntroBeginOutro. Once the outro begins nothing is pointer-driven any more.
    function onPointerMove(e) {
      if (coarsePointer) return;
      pointerTX = (e.clientX / window.innerWidth) * 2 - 1;
      pointerTY = (e.clientY / window.innerHeight) * 2 - 1;
    }
    function onResize() {
      if (!_renderer || !_camera) return;
      var w = stageEl.clientWidth, h = stageEl.clientHeight;
      if (!w || !h) return;
      _camera.aspect = w / h;
      _camera.updateProjectionMatrix();
      _renderer.setSize(w, h);
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('resize', onResize);
    _onPointerMove = onPointerMove;
    _onResize = onResize;

    function kjrUpdateCardFlight(card, t) {
      var p = kjrClamp01((t - card.launchAt) / CARD_FLIGHT_DURATION);
      if (t < card.launchAt) { card.mat.opacity = 0; return; }
      var ease = kjrEaseOutCubic(p);
      var rotFactor = 1 - ease;
      card.mesh.position.set(
        kjrLerp(card.startPos.x, card.restPos.x, ease),
        kjrLerp(card.startPos.y, card.restPos.y, ease) + card.arcLift * Math.sin(p * Math.PI),
        kjrLerp(card.startPos.z, card.restPos.z, ease) + card.closeHump * Math.sin(p * Math.PI)
      );
      card.mesh.rotation.set(
        card.finalTilt.x * ease + Math.sin(p * Math.PI * card.spinX * 2) * rotFactor * 1.1,
        card.finalTilt.y * ease + card.spinY * Math.PI * 2 * rotFactor,
        card.finalTilt.z * ease + Math.sin(p * Math.PI * card.spinZ * 2) * rotFactor
      );
      var pop = CARD_ORBIT_SCALE * (0.6 + 0.4 * Math.min(1, p / 0.15));
      card.mesh.scale.set(pop, pop, 1);
      card.mat.opacity = Math.min(1, p / 0.2);
      if (p >= 1 && !card.settled) card.settled = true;
      if (card.settled) {
        card.mesh.position.x = card.restPos.x + Math.sin(t * 0.5 + card.bobPhase) * 0.05;
        card.mesh.position.y = card.restPos.y + Math.sin(t * 0.9 + card.bobPhase) * 0.08;
        card.mesh.rotation.z = card.finalTilt.z + Math.sin(t * 0.6 + card.bobPhase) * 0.03;
      }
    }

    function tick() {
      _raf = requestAnimationFrame(tick);
      kjrIntroArmWatchdog(HEARTBEAT_WINDOW_MS); // heartbeat: this frame actually ran, so re-arm fresh regardless of pace
      try {
        var t = (performance.now() - _sceneStartTime) / 1000; // seconds since the scene actually started rendering
        var dt = Math.min(0.05, Math.max(0, t - lastT)); lastT = t;
        if (!_introPhaseLog.length || _introPhaseLog[_introPhaseLog.length - 1].state !== introState) {
          _introPhaseLog.push({ state: introState, tMs: Math.round(t * 1000) });
        }

        if (coarsePointer) {
          pointerX = Math.sin(t * 0.3) * 0.4;
          pointerY = Math.cos(t * 0.24) * 0.2;
        } else {
          pointerX += (pointerTX - pointerX) * 0.04;
          pointerY += (pointerTY - pointerY) * 0.04;
        }
        if (!_outroActive && t >= PACK_DURATION) kjrIntroBeginOutro(false);
        if (!packHidden) sweepTex.offset.x = (sweepTex.offset.x + dt * 0.35) % 1; // moving holo sweep while the pack is onscreen

        if (_outroActive) {
          if (!outroCaptured) {
            outroCaptured = true;
            if (introIconMesh) {
              var vFov = camera.fov * Math.PI / 180;
              var halfH = ICON_DEPTH * Math.tan(vFov / 2);
              var halfW = halfH * camera.aspect;
              var iconW = ICON_TARGET_FRAC * 2 * halfW;
              var iconH = iconW / iconAspect;
              introIconMesh.scale.set(iconW, iconH, 1);
              introIconMesh.position.set(camera.position.x, camera.position.y, camera.position.z - ICON_DEPTH);
              introIconGlow.scale.set(iconW * 1.7, iconH * 1.7, 1);
              introIconGlow.position.set(camera.position.x, camera.position.y, camera.position.z - ICON_DEPTH - 0.05);
            }
          }
          var fadeDur = _accelerated ? OUTRO_FADE_ACCEL : OUTRO_FADE_DURATION;
          var holdDur = _accelerated ? OUTRO_HOLD_ACCEL : OUTRO_HOLD_DURATION;
          var elapsed = t - _outroStart;

          var fadeK = Math.min(1, elapsed / fadeDur);
          fadeK = fadeK * fadeK * (3 - 2 * fadeK);
          var worldOpacity = 1 - fadeK;
          if (packGroup.visible) { frontMat.opacity = backMat.opacity = sideMat.opacity = worldOpacity; sweepMat.opacity = 0.35 * worldOpacity; }
          if (crimpMesh.visible) { crimpMat.opacity = worldOpacity; }
          cards.forEach(function (c) { c.mat.opacity = worldOpacity; });
          hitGlowMat.opacity = Math.min(hitGlowMat.opacity, worldOpacity);
          foilMat.opacity = Math.min(foilMat.opacity, worldOpacity);
          moteMat.opacity = 0.75 * worldOpacity;
          scene.fog.near = fogNear0 + (FOG_NEAR_TARGET - fogNear0) * fadeK;
          scene.fog.far = fogFar0 + (FOG_FAR_TARGET - fogFar0) * fadeK;

          if (introIconMat) { introIconMat.opacity = fadeK; introIconGlowMat.opacity = fadeK * 0.5; }

          var holdK = Math.max(0, Math.min(1, (elapsed - fadeDur) / holdDur));
          if (holdK > 0 && !holdEntered) { holdEntered = true; } // entering outro hold (heartbeat above already covers this)
          if (!_accelerated) introState = holdK > 0 ? 'holding' : 'outro'; // debug/test visibility - accelerated stays 'skipped'
        } else {
          if (t < T_ANT_END) {
            introState = 'anticipation';
            var bobY = Math.sin(t * 1.3) * 0.08;
            var tiltX = pointerY * 0.06, tiltY = pointerX * 0.09;
            var squeezeWindow = kjrClamp01((t - 0.7) / 0.5);
            var squeeze = squeezeWindow * Math.sin(t * 38) * 0.028;
            packGroup.position.set(0, bobY, PACK_Z);
            packGroup.rotation.set(tiltX, tiltY, 0);
            packBody.scale.set(1 - squeeze, 1 + squeeze * 0.6, 1);
          } else if (t < T_RIP_END) {
            introState = 'rip';
            if (!ripTriggered) {
              ripTriggered = true;
              scene.attach(crimpMesh); // detaches from packGroup, preserving its current world transform
              var tearY = crimpMesh.position.y;
              kjrIntroFoilBurst(tearY, PACK_Z + packDepth, 1, t);
            }
            var ripP = (t - T_ANT_END) / RIP_DURATION;
            crimpMesh.position.y += 1.6 * dt;
            crimpMesh.position.z += 1.0 * dt;
            crimpMesh.rotation.x += 2.2 * dt;
            crimpMat.opacity = 1 - ripP;
            packGroup.position.y -= 0.5 * dt;
            // Pack body itself stays fully visible through the rip (only the crimp strip fades here) -
            // it keeps tilting/dropping and only fades once enough cards have burst out, below.
          } else {
            if (!burstEntered) { burstEntered = true; } // entering burst (heartbeat above already covers this)
            if (t < T_RIP_END + PACK_BODY_HOLD_UNTIL + PACK_BODY_FADE_TAIL) {
              // still onscreen: keep tilting and dropping so the cards read as bursting out of the
              // pack, not appearing from nothing (v3.25 round 2 burst-energy fix)
              packGroup.position.y -= 0.35 * dt;
              packGroup.rotation.x += 0.5 * dt;
              packGroup.rotation.z += 0.25 * dt;
              var bodyFadeP = kjrClamp01((t - (T_RIP_END + PACK_BODY_HOLD_UNTIL)) / PACK_BODY_FADE_TAIL);
              frontMat.opacity = backMat.opacity = sideMat.opacity = 1 - bodyFadeP;
              sweepMat.opacity = 0.35 * (1 - bodyFadeP);
            } else if (!packHidden) {
              packHidden = true; packGroup.visible = false; crimpMesh.visible = false;
            }
            if (t < T_BURST_END) introState = 'burst'; else introState = 'hit';

            if (!hitCaptured && t >= T_BURST_END) {
              hitCaptured = true; hitStartT = t; // entering hit (heartbeat above already covers this)
              hitStartPos = hitCard.mesh.position.clone();
              hitStartRot = hitCard.mesh.rotation.clone();
              hitStartScale = hitCard.mesh.scale.x;
            }
            for (var i = 0; i < cards.length; i++) {
              var card = cards[i];
              if (!card.foilBurstDone && t >= card.launchAt) {
                card.foilBurstDone = true;
                kjrIntroFoilBurst(card.startPos.y, card.startPos.z, 0.65, t); // a mote puff per launch keeps the burst feeling alive throughout, not just at the rip
              }
              if (card.isHit && hitCaptured) {
                var p2 = kjrClamp01((t - hitStartT) / HIT_EASE_DURATION);
                var e2 = kjrEaseOutCubic(p2);
                card.mesh.position.set(
                  kjrLerp(hitStartPos.x, 0, e2), kjrLerp(hitStartPos.y, 0, e2), kjrLerp(hitStartPos.z, HIT_Z, e2)
                );
                card.mesh.rotation.set(
                  kjrLerp(hitStartRot.x, 0, e2), kjrLerp(hitStartRot.y, 0, e2), kjrLerp(hitStartRot.z, 0, e2)
                );
                var hs = kjrLerp(hitStartScale, hitTargetScale, e2);
                card.mesh.scale.set(hs, hs, 1);
                card.mat.opacity = 1;
                hitGlow.position.copy(card.mesh.position);
                hitGlow.scale.set(hs * 1.9, hs * 1.9 * 1.4, 1);
                if (p2 >= 1) {
                  hitGlowMat.opacity = 0.4 + Math.sin((t - hitStartT) * 3) * 0.15;
                } else {
                  hitGlowMat.opacity = e2 * 0.5;
                }
              } else {
                kjrUpdateCardFlight(card, t);
              }
            }
          }
        }

        // Foil decay/motion, unconditional so it keeps running across rip/burst/hit (previously nested
        // only inside the rip branch, which silently froze the motes the instant burst began - the
        // root cause of the "empty, no particles" burst defect). Skipped once the outro's own fade
        // takes over foilMat.opacity via the min() blend above.
        if (!_outroActive && foilTriggered) {
          var foilElapsed = t - foilStartT;
          if (foilElapsed < FOIL_LIFE) {
            var fpos = foilGeo.attributes.position.array;
            for (var pi = 0; pi < foilCount; pi++) {
              fpos[pi * 3] += foilVel[pi * 3] * dt;
              fpos[pi * 3 + 1] += foilVel[pi * 3 + 1] * dt;
              foilVel[pi * 3 + 1] -= 0.8 * dt; // gentle gravity, foil arcs then settles
              fpos[pi * 3 + 2] += foilVel[pi * 3 + 2] * dt;
            }
            foilGeo.attributes.position.needsUpdate = true;
            foilMat.opacity = 1 - (foilElapsed / FOIL_LIFE);
          } else {
            foilMat.opacity = 0;
          }
        }

        // Progressive real-texture reveal (v3.30): each overlay tracks its own card's base opacity, so the
        // cross-fade respects that card's flight fade-in and the outro fade-out, and eases in over REVEAL_FADE
        // from the moment its background fetch resolved - whenever in the choreography that happens to land.
        for (var rvi = 0; rvi < cards.length; rvi++) {
          var rvc = cards[rvi];
          if (!rvc.frontMesh.visible) continue;
          if (rvc.realReady && rvc.revealP < 1) rvc.revealP = kjrClamp01(rvc.revealP + dt / REVEAL_FADE);
          rvc.frontMat.opacity = rvc.mat.opacity * rvc.revealP;
        }

        renderer.render(scene, camera);
        if (!canvasFadedIn) {
          canvasFadedIn = true;
          renderer.domElement.classList.add('kjr-in'); // #intro-word stays hidden throughout a scene run - it's kill-switch-only now
        }
      } catch (e) {
        kjrIntroForceRemove(e);
      }
    }
    // Kick off the six real-card fetches in the BACKGROUND, now that the scene is fully built and about to
    // render (v3.30). Each resolves independently; the winning texture is stashed on its card and the reveal
    // pass in tick() cross-fades it in over the holo back. A fetch that fails or never returns just leaves the
    // holo back in place. This runs AFTER the whole scene exists, so no round trip here can delay first paint.
    cards.forEach(function (card) {
      if (!card.slot || card.slot.procedural) return;
      kjrIntroFetchSlotTexture(THREE, card.slot).then(function (tex) {
        if (!tex) return;
        if (_removed) { try { tex.dispose(); } catch (e) { /* texture may already be disposed, nothing to recover */ } return; } // resolved after teardown - dispose the orphan, do not touch a torn-down scene
        card.frontMat.map = tex;
        card.frontMat.needsUpdate = true;
        card.frontMesh.visible = true;
        card.realReady = true; // tick() eases revealP 0 -> 1 from here
        _introResolvedCardCount++;
      }).catch(function () { /* card keeps its holo back for the rest of the run */ });
    });

    introState = 'scene';
    _sceneStartTime = performance.now();
    // Per-frame heartbeat takes over from here (v3.29) - one initial arm now covers the scene-build-to
    // -first-frame gap (tick() hasn't run yet to re-arm itself), then tick() re-arms fresh at the top of
    // every subsequent frame for the rest of the run (see kjrIntroArmWatchdog).
    kjrIntroArmWatchdog(HEARTBEAT_WINDOW_MS);
    tick();
  }

  // Begins the icon outro, natural or accelerated (compressed). Idempotent via
  // _outroActive - a click during an already-active outro (natural or a prior
  // click) is a no-op here, the teardown it already scheduled is imminent either way.
  function kjrIntroBeginOutro(accelerated) {
    if (_outroActive) return;
    _outroActive = true;
    _accelerated = accelerated;
    introState = accelerated ? 'skipped' : 'outro';
    _outroStart = (performance.now() - _sceneStartTime) / 1000;
    var fadeDur = accelerated ? OUTRO_FADE_ACCEL : OUTRO_FADE_DURATION;
    var holdDur = accelerated ? OUTRO_HOLD_ACCEL : OUTRO_HOLD_DURATION;
    var tailMs = accelerated ? ACCEL_DISSOLVE_MS : DISSOLVE_MS;
    // entering the outro fade - tick() is still running and re-arming the heartbeat every frame, no
    // separate arm needed here
    _introTimers.push(setTimeout(function () { kjrIntroDissolve(tailMs); }, (fadeDur + holdDur) * 1000));
  }

  function kjrIntroSkip() {
    // _outroActive guards a second click/key during the accelerated outro (kjrIntroBeginOutro
    // already sets it synchronously) - deliberately NOT setting _ending here, that belongs to
    // kjrIntroDissolve alone, or its deferred call from kjrIntroBeginOutro would find _ending
    // already true and silently no-op, and teardown would never fire.
    if (_ending || _outroActive) return;
    introState = 'skipped';
    if (_scene && _camera) {
      kjrIntroBeginOutro(true); // compressed icon fade + brief hold, then a short dissolve tail - no pack physics on this path
    } else {
      kjrIntroDissolve(); // CSS-only phase or asset loading - no scene yet, flat ~260ms fade
    }
  }

  function kjrIntroDissolve(ms) {
    if (_ending) return;
    _ending = true;
    // starting the dissolve - if a scene is running tick()'s own heartbeat still covers it; if no scene
    // exists yet (kill-switch/skip-before-scene path) the setTimeout below is a short, self-sufficient
    // safety net on its own
    var el = document.getElementById('intro');
    if (el) el.classList.add('kjr-intro-out');
    _introTimers.push(setTimeout(kjrIntroTeardown, ms || DISSOLVE_MS));
  }

  // #intro-word (the whale icon, no text) is hidden by default (styles.css) -
  // the scene carries its own brand beat now. Only the four kill-switch paths
  // below call this, so the CSS fallback greeting still reads on every one of them.
  function kjrIntroShowWord() {
    var el = document.getElementById('intro-word');
    if (el) el.classList.add('kjr-intro-word-show');
  }

  function kjrIntroForceRemove(err) {
    // console.warn itself is what's guarded here (cosmetic intro sequence,
    // never worth blocking teardown over a logging call that fails).
    if (err) { try { console.warn('[intro] stopped:', err); } catch (e2) {} }
    _ending = true;
    kjrIntroTeardown();
  }

  function kjrIntroTeardown() {
    if (_removed) return;
    _removed = true;
    try {
      introState = 'done';
      _introTimers.forEach(function (id) { clearTimeout(id); });
      _introTimers.length = 0;
      if (_raf) { cancelAnimationFrame(_raf); _raf = null; }
      if (_onPointerMove) { window.removeEventListener('pointermove', _onPointerMove); _onPointerMove = null; }
      if (_onResize) { window.removeEventListener('resize', _onResize); _onResize = null; }
      window.removeEventListener('pointerdown', kjrIntroSkip);
      window.removeEventListener('keydown', kjrIntroSkip);
      try {
        if (_scene) {
          _scene.traverse(function (obj) {
            if (obj.isInstancedMesh && typeof obj.dispose === 'function') obj.dispose(); // frees the per-instance matrix buffer
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
              var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              mats.forEach(function (m) { if (m.map) m.map.dispose(); m.dispose(); });
            }
          });
        }
        if (_renderer) {
          _renderer.dispose();
          if (_renderer.forceContextLoss) _renderer.forceContextLoss();
          if (_renderer.domElement && _renderer.domElement.parentNode) _renderer.domElement.parentNode.removeChild(_renderer.domElement);
        }
      } catch (e3) { /* best-effort disposal, never block removal */ }
      // Cosmetic: revoking an already-revoked or never-created blob URL just
      // throws harmlessly, nothing left to free either way.
      _introObjectUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e4) {} });
      _introObjectUrls.length = 0;
      var el = document.getElementById('intro');
      if (el && el.parentNode) el.parentNode.removeChild(el);
      _scene = null; _camera = null; _renderer = null;
      _introIconMesh = null; _introHitCardMesh = null; _introTHREE = null;
    } finally {
      // Restore toast()/toastError() and replay anything queued during the
      // intro, in order, through the app's real toast mechanism - runs on
      // every exit path (natural, skip, kill-switch, hard ceiling, error),
      // exactly once, even if the block above throws.
      kjrIntroReplayToasts();
    }
  }

  async function kjrIntroMain() {
    _introStartTime = performance.now();
    var introEl = document.getElementById('intro');
    if (!introEl) return; // markup missing - nothing to control
    var stageEl = document.getElementById('intro-stage');

    kjrIntroInterceptToast(); // every path below now funnels to kjrIntroTeardown, safe to intercept from here
    introState = 'css';
    window.addEventListener('pointerdown', kjrIntroSkip, { passive: true });
    window.addEventListener('keydown', kjrIntroSkip);
    // Bootstrap deadline: only fires if the scene never starts rendering (kjrIntroBuildScene sets
    // _sceneStartTime on its first tick and installs the real ceiling itself from there).
    _introTimers.push(setTimeout(function () {
      if (_sceneStartTime) return; // scene is already running, the re-anchored ceiling below owns this now
      _introCeilingHit = true; kjrIntroForceRemove();
    }, BOOTSTRAP_CEILING_MS));
    // Unconditional last-resort backstop, independent of the above two - always page-load-anchored.
    _introTimers.push(setTimeout(function () { _introCeilingHit = true; kjrIntroForceRemove(); }, ABSOLUTE_BACKSTOP_MS));

    if (!kjrIntroEnabled()) { introKillSwitch = 'settings-off'; kjrIntroShowWord(); _introTimers.push(setTimeout(kjrIntroDissolve, KILLSWITCH_FADE_MS)); return; }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { introKillSwitch = 'reduced-motion'; kjrIntroShowWord(); _introTimers.push(setTimeout(kjrIntroDissolve, KILLSWITCH_FADE_MS)); return; }
    if (!kjrIntroHasWebGL()) { introKillSwitch = 'no-webgl'; kjrIntroShowWord(); _introTimers.push(setTimeout(kjrIntroDissolve, KILLSWITCH_FADE_MS)); return; }

    var THREE;
    try {
      THREE = await import('./Assets/lib/three.module.js?v=3.31');
    } catch (e) {
      introKillSwitch = 'import-failed';
      kjrIntroShowWord();
      _introTimers.push(setTimeout(kjrIntroDissolve, KILLSWITCH_FADE_MS));
      return;
    }
    if (_ending) return; // skipped during the import

    await kjrIntroBuildScene(THREE, stageEl);
  }

  kjrIntroMain().catch(function (e) { introKillSwitch = introKillSwitch || 'error'; kjrIntroForceRemove(e); });
})();

/* ===== Sign-in gate whale drift (v3.81) =====
   A short Three.js scene for the gate's loading state, drawn into #kjr-auth-scene over the static whale <img> that index.html and
   styles.css already show. It is decoration and nothing waits on it: kjrAuthBoot is unchanged, and app.js has one line in
   _kjrShowAuthState (kjrGateSceneState, every state change) and one in _kjrSetAuthGate (kjrGateSceneStop, when the gate hides).
   Any failure leaves the static whale on screen. It shares nothing with the launch intro above, ignores kujira_intro_enabled,
   adds no window pointer or key listener and does not touch the toasts or the sign-in form.
   Start: the loading state must still be showing 250ms after it appeared, prefers-reduced-motion must not be set and WebGL must
   exist (a throwaway canvas probe whose context is released at once, before anything is fetched). Then three.js is imported (4s ceiling, the URL the intro uses, so
   sw.js already precaches it) and the whale image is loaded. The scene is orthographic and measured in CSS pixels: the whale on a
   plane (76% of the box width, 420px and 90% of its height at most, aspect kept) bobbing 6px on a 3.2s sine with a 2 degree tilt, an
   accent glow sprite behind it that breathes, and foil motes (40, more on a bigger box, 140 at most) in the accent and the whale's pastels drifting up and wrapping.
   The canvas fades in over 260ms after its first frame, the static whale fades out under it.
   Stop: on any other gate state and when the gate hides. If the box is still on screen the canvas fades out for 260ms first, but
   the loading state is already display:none when either hook runs, so in practice everything is disposed on the spot: each
   geometry, material and texture, the renderer, its WebGL context (forceContextLoss), the canvas and both listeners (window
   resize, document visibilitychange). No WebGL context outlives the loading state.
   Debug: window.__gateSceneDebug.info() (phase, why it fell back, counters, timings from the moment the loading state showed). */
var KJR_GATE_SCENE_DELAY_MS = 250;   // the loading state must still show this long after it appeared, so a quick session check never starts a scene
var KJR_GATE_SCENE_IMPORT_MS = 4000; // ceiling on the three.js import, past it the static whale stays
var KJR_GATE_SCENE_FADE_MS = 260;    // canvas fade in and out, the figure the stylesheet transition uses
var KJR_GATE_SCENE_MOTES = 40;        // the fewest, a full screen (v4.11) gets one for every KJR_GATE_SCENE_MOTE_AREA px, up to the most
var KJR_GATE_SCENE_MOTES_MAX = 140;
var KJR_GATE_SCENE_MOTE_AREA = 3600;
var KJR_GATE_SCENE_WHALE_W = 0.76;    // whale width, share of the box, and its ceiling in CSS pixels (.kjr-auth-scene-fallback has the same two)
var KJR_GATE_SCENE_WHALE_MAX_PX = 420;
var KJR_GATE_SCENE_BOB_PX = 6;       // whale bob, amplitude in CSS pixels
var KJR_GATE_SCENE_BOB_S = 3.2;      // and its period in seconds
var KJR_GATE_SCENE_TILT_RAD = 2 * Math.PI / 180;
var KJR_GATE_SCENE_MARGIN_PX = 8;    // motes wrap this far outside the box, so a wrap is never seen
var KJR_GATE_SCENE_IMG = './Assets/whale-icon.png';
// The whale's own pastels (cyan, pink, yellow, lavender, coral). Normal blending on the light box would wash them out, so light takes
// the same hues one step deeper. The accent is read from --accent (the glow and one mote in six), these are the fallbacks.
var KJR_GATE_SCENE_PASTELS_DARK = [0x7FE3F0, 0xFF9FD2, 0xFFF08A, 0xB3A5FF, 0xFFA5A0];
var KJR_GATE_SCENE_PASTELS_LIGHT = [0x1FA9BD, 0xD6408F, 0xC99A00, 0x7A69E0, 0xD9605A];
var _kjrGateScene = {
  phase: 'idle',   // idle, pending (start timer armed), loading (import or image in flight), running, stopping (fading out before the dispose)
  token: 0,        // every stop bumps it, an async step that resumes under an older token drops its work and builds nothing
  timer: 0, stopTimer: 0, raf: 0,
  paused: false,   // the tab is hidden, no frame is queued
  last: 0, time: 0, // previous frame timestamp (0 after a pause) and seconds of animation played, which only advances by a capped frame delta
  live: false,     // the first frame has rendered
  onResize: null, onVis: null,
  res: null,       // what this run built, null whenever nothing is built
  reason: '',      // why the last run fell back to the static whale, '' for a running scene
  marks: { shown: 0, start: 0, imported: 0, built: 0, firstFrame: 0 },
  stats: { starts: 0, frames: 0, contextLosses: 0, disposed: { geometries: 0, materials: 0, textures: 0, renderers: 0 } }
};

// The seam for the library: one call site, so a test can replace this global.
function kjrGateSceneImport() { return import('./Assets/lib/three.module.js?v=3.31'); }

function kjrGateSceneWarn(err) {
  try { console.warn('[gate-scene] stopped:', err); } catch (e) { /* logging must never be the thing that throws */ }
}

function kjrGateSceneError(reason, message) {
  var e = new Error(message || reason);
  e.gateReason = reason;
  return e;
}

// The loading state is on screen: a real gate (app.js tells a harness without one by the tag, section) with its loading state shown.
function kjrGateSceneLoadingVisible() {
  var gate = document.getElementById('kjr-auth-gate');
  if (!gate || gate.tagName !== 'SECTION' || gate.hidden) return false;
  var loading = document.getElementById('kjr-auth-loading');
  return !!loading && !loading.hidden;
}

// A throwaway canvas is asked for a context. That context is real, so it is released on the spot (WEBGL_lose_context) rather than left
// for the garbage collector: the only context the scene may leave open is the renderer's, and kjrGateSceneFinalise loses that one.
function kjrGateSceneHasWebGL() {
  try {
    var c = document.createElement('canvas');
    var gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return false;
    try {
      var lose = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_lose_context') : null;
      if (lose && typeof lose.loseContext === 'function') lose.loseContext();
    } catch (e) { /* a probe that will not let go is left to the garbage collector */ }
    return true;
  } catch (e) { return false; }
}

// '' when a scene may start, else the reason it must not. Cheapest first, and nothing is fetched until all of them pass.
function kjrGateSceneSkipReason() {
  if (!kjrGateSceneLoadingVisible()) return 'left-loading';
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'reduced-motion';
  } catch (e) { /* no media query support, treated as no preference */ }
  if (!document.getElementById('kjr-auth-scene')) return 'no-box';
  if (!kjrGateSceneHasWebGL()) return 'no-webgl';
  return '';
}

// The hook app.js calls from _kjrShowAuthState with the id it is showing. The loading state arms the start timer, any other state stops
// the scene. A scene must never be able to break the gate, so nothing in here throws.
function kjrGateSceneState(stateId) {
  try {
    var S = _kjrGateScene;
    if (stateId !== 'kjr-auth-loading') { kjrGateSceneStop(); return; }
    if (S.phase === 'stopping') kjrGateSceneStop(true);
    if (S.phase !== 'idle') return; // armed, loading or running already
    S.marks = { shown: performance.now(), start: 0, imported: 0, built: 0, firstFrame: 0 }; // a new run, so the timings are its own
    S.timer = setTimeout(function () { S.timer = 0; kjrGateSceneStart(); }, KJR_GATE_SCENE_DELAY_MS);
    S.phase = 'pending';
  } catch (e) { kjrGateSceneWarn(e); }
}

function kjrGateSceneStart() {
  try {
    var S = _kjrGateScene;
    if (S.phase === 'stopping') kjrGateSceneStop(true);
    if (S.phase === 'loading' || S.phase === 'running') return; // a second start while one runs is a no-op
    if (S.timer) { clearTimeout(S.timer); S.timer = 0; }
    S.phase = 'idle';
    if (!S.marks.shown) S.marks.shown = performance.now();
    var skip = kjrGateSceneSkipReason();
    if (skip) { S.reason = skip; return; }
    var token = ++S.token;
    S.phase = 'loading';
    S.reason = '';
    S.stats.starts++;
    S.marks.start = performance.now();
    kjrGateSceneLoadThree().then(function (THREE) {
      if (token !== S.token) return; // the state moved on while the library came in
      S.marks.imported = performance.now();
      return kjrGateSceneLoadImage().then(function (img) {
        if (token !== S.token) return;
        kjrGateSceneBuild(THREE, img);
      });
    }).catch(function (e) {
      if (token !== S.token) return;
      kjrGateSceneFail((e && e.gateReason) || 'error', e, !(e && e.gateReason)); // an import or image failure is expected offline, only the rest is worth a warning
    });
  } catch (e) { kjrGateSceneFail('error', e, true); }
}

function kjrGateSceneLoadThree() {
  return new Promise(function (resolve, reject) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      reject(kjrGateSceneError('import-timeout', 'three.js import took longer than ' + KJR_GATE_SCENE_IMPORT_MS + 'ms'));
    }, KJR_GATE_SCENE_IMPORT_MS);
    function settle(fn, value) { if (done) return; done = true; clearTimeout(timer); fn(value); }
    try {
      Promise.resolve(kjrGateSceneImport()).then(
        function (ns) { settle(resolve, ns); },
        function (e) { settle(reject, kjrGateSceneError('import-failed', e && e.message)); }
      );
    } catch (e) { settle(reject, kjrGateSceneError('import-failed', e && e.message)); }
  });
}

function kjrGateSceneLoadImage() {
  return new Promise(function (resolve, reject) {
    var img = new Image();
    img.onload = function () { resolve(img); };
    img.onerror = function () { reject(kjrGateSceneError('image-failed', 'whale image did not load')); };
    img.src = KJR_GATE_SCENE_IMG;
  });
}

// A soft white round, tinted by each material's colour. One texture serves the glow sprite and the motes.
function kjrGateSceneSoftCanvas() {
  var s = 64;
  var c = document.createElement('canvas');
  c.width = c.height = s;
  var g = c.getContext('2d');
  if (!g) throw new Error('no 2d canvas context');
  var grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.7)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.2)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return c;
}

function kjrGateSceneAccent(light) {
  var hex = light ? 0x5B4BD1 : 0x9F8CFF;
  try {
    var m = /^#([0-9a-f]{6})$/i.exec(String(getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim());
    if (m) hex = parseInt(m[1], 16);
  } catch (e) { /* the constants above are the same two values the stylesheet declares */ }
  return hex;
}

// Builds the whole scene, then starts the loop. Everything made is recorded in R as it is made, so kjrGateSceneFinalise can free a
// half-built run too. Any throw ends in the fallback.
function kjrGateSceneBuild(THREE, img) {
  var S = _kjrGateScene;
  var box = document.getElementById('kjr-auth-scene');
  var W = box ? box.clientWidth : 0, H = box ? box.clientHeight : 0;
  if (!(W > 0) || !(H > 0)) { kjrGateSceneFail('no-size'); return; }
  var R = S.res = {
    THREE: THREE, box: box, W: W, H: H, aspect: 1, canvas: null, renderer: null, scene: null, camera: null,
    whale: null, glow: null, glowMat: null, glowBase: 0, glowAmp: 0, glowSize: 0, moteAttr: null, positions: null, motes: null,
    items: { geometries: [], materials: [], textures: [] }
  };
  try {
    var light = document.documentElement.classList.contains('light');
    var blend = light ? THREE.NormalBlending : THREE.AdditiveBlending;
    var track = function (kind, obj) { R.items[kind].push(obj); return obj; };
    var accent = kjrGateSceneAccent(light);

    var renderer = R.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false); // the stylesheet sizes the canvas, so no inline width and height
    R.canvas = renderer.domElement;

    var scene = R.scene = new THREE.Scene();
    var camera = R.camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 0.1, 100);
    camera.position.z = 10;

    var soft = track('textures', new THREE.CanvasTexture(kjrGateSceneSoftCanvas()));
    var whaleTex = track('textures', new THREE.Texture(img));
    if (THREE.SRGBColorSpace) whaleTex.colorSpace = THREE.SRGBColorSpace;
    whaleTex.needsUpdate = true;
    R.aspect = (img && img.naturalWidth > 0 && img.naturalHeight > 0) ? img.naturalWidth / img.naturalHeight : 1;

    // Back to front by renderOrder with no depth test: the glow, then the motes, then the whale.
    R.glowBase = light ? 0.3 : 0.5;
    R.glowAmp = light ? 0.08 : 0.12;
    var glowMat = R.glowMat = track('materials', new THREE.SpriteMaterial({ map: soft, color: accent, transparent: true, opacity: R.glowBase, blending: blend, depthTest: false, depthWrite: false }));
    var glow = R.glow = new THREE.Sprite(glowMat);
    glow.renderOrder = 0;
    scene.add(glow);

    var n = Math.max(KJR_GATE_SCENE_MOTES, Math.min(KJR_GATE_SCENE_MOTES_MAX, Math.round(W * H / KJR_GATE_SCENE_MOTE_AREA)));
    var pastels = light ? KJR_GATE_SCENE_PASTELS_LIGHT : KJR_GATE_SCENE_PASTELS_DARK;
    var tones = [accent].concat(pastels).map(function (hex) { var c = new THREE.Color(hex); return [c.r, c.g, c.b]; });
    var positions = R.positions = new Float32Array(n * 3);
    var colours = new Float32Array(n * 3);
    var motes = R.motes = { n: n, nx: [], ny: [], speed: [], amp: [], freq: [], phase: [] };
    for (var i = 0; i < n; i++) {
      motes.nx.push(Math.random());
      motes.ny.push(Math.random());
      motes.speed.push(9 + Math.random() * 17);      // px per second, upward
      motes.amp.push(1.5 + Math.random() * 3.5);     // px of sideways sway
      motes.freq.push(0.4 + Math.random() * 0.8);
      motes.phase.push(Math.random() * Math.PI * 2);
      var tone = tones[i % tones.length];
      colours[i * 3] = tone[0]; colours[i * 3 + 1] = tone[1]; colours[i * 3 + 2] = tone[2];
    }
    var moteGeo = track('geometries', new THREE.BufferGeometry());
    var moteAttr = R.moteAttr = new THREE.BufferAttribute(positions, 3);
    moteGeo.setAttribute('position', moteAttr);
    moteGeo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    var moteMat = track('materials', new THREE.PointsMaterial({ size: 4.5, map: soft, vertexColors: true, transparent: true, opacity: light ? 0.85 : 0.9, blending: blend, depthTest: false, depthWrite: false, sizeAttenuation: false }));
    var points = new THREE.Points(moteGeo, moteMat);
    points.renderOrder = 1;
    points.frustumCulled = false; // the points move every frame, the bounding sphere is from their first positions
    scene.add(points);

    var whaleGeo = track('geometries', new THREE.PlaneGeometry(1, 1));
    var whaleMat = track('materials', new THREE.MeshBasicMaterial({ map: whaleTex, transparent: true, depthTest: false, depthWrite: false }));
    var whale = R.whale = new THREE.Mesh(whaleGeo, whaleMat);
    whale.renderOrder = 2;
    scene.add(whale);

    kjrGateSceneFit(R);
    kjrGateSceneAnimate(R, 0, 0);
    box.appendChild(R.canvas);

    S.onResize = function () { kjrGateSceneGuard(kjrGateSceneResize); };
    S.onVis = function () { kjrGateSceneGuard(kjrGateSceneVisibility); };
    window.addEventListener('resize', S.onResize);
    document.addEventListener('visibilitychange', S.onVis);

    S.marks.built = performance.now();
    S.time = 0; S.last = 0; S.live = false;
    S.paused = !!document.hidden;
    S.phase = 'running';
    if (!S.paused) S.raf = requestAnimationFrame(kjrGateSceneFrame);
  } catch (e) { kjrGateSceneFail('error', e, true); }
}

// The whale fills at most 76% of the box width (420px) and 90% of its height, aspect kept (the stylesheet gives the static whale the same
// box and object-fit: contain, so the two overlap at rest). The glow is a little larger than the whale and never taller than the box.
function kjrGateSceneFit(R) {
  var pw = Math.min(KJR_GATE_SCENE_WHALE_W * R.W, KJR_GATE_SCENE_WHALE_MAX_PX), ph = pw / R.aspect, maxH = 0.9 * R.H;
  if (ph > maxH) { ph = maxH; pw = ph * R.aspect; }
  R.whale.scale.set(pw, ph, 1);
  R.glowSize = Math.min(pw * 1.55, R.H * 1.05);
}

// One step of the animation at t seconds. dt is the seconds since the last step, the motes drift by it.
function kjrGateSceneAnimate(R, t, dt) {
  var s = Math.sin(t * 2 * Math.PI / KJR_GATE_SCENE_BOB_S);
  R.whale.position.y = s * KJR_GATE_SCENE_BOB_PX;
  R.whale.rotation.z = s * KJR_GATE_SCENE_TILT_RAD; // nose up as it rises
  var breathe = Math.sin(t * 2 * Math.PI / 4.8 + 1.1);
  R.glowMat.opacity = R.glowBase + R.glowAmp * breathe;
  var gs = R.glowSize * (1 + 0.025 * breathe);
  R.glow.scale.set(gs, gs, 1);
  var m = R.motes, pos = R.positions, span = R.H + 2 * KJR_GATE_SCENE_MARGIN_PX;
  for (var i = 0; i < m.n; i++) {
    var ny = m.ny[i] + dt * m.speed[i] / span;
    if (ny >= 1) { ny -= Math.floor(ny); m.nx[i] = Math.random(); } // off the top, back in at the bottom on a fresh column
    m.ny[i] = ny;
    pos[i * 3] = (m.nx[i] - 0.5) * R.W + Math.sin(t * m.freq[i] + m.phase[i]) * m.amp[i];
    pos[i * 3 + 1] = (ny - 0.5) * span;
    pos[i * 3 + 2] = 0;
  }
  R.moteAttr.needsUpdate = true;
}

function kjrGateSceneFrame(ts) {
  var S = _kjrGateScene, R = S.res;
  S.raf = 0;
  if (!R || S.paused || (S.phase !== 'running' && S.phase !== 'stopping')) return;
  try {
    S.raf = requestAnimationFrame(kjrGateSceneFrame);
    var now = (typeof ts === 'number' && isFinite(ts)) ? ts : performance.now();
    var dt = S.last ? Math.min(0.1, Math.max(0, (now - S.last) / 1000)) : 0;
    S.last = now;
    S.time += dt;
    kjrGateSceneAnimate(R, S.time, dt);
    R.renderer.render(R.scene, R.camera);
    S.stats.frames++;
    if (!S.live && S.phase === 'running') { // a fade-out that began before the first frame must not fade the canvas in
      S.live = true;
      S.marks.firstFrame = performance.now();
      R.canvas.classList.add('kjr-in');       // the canvas fades in over 260ms
      R.box.classList.add('kjr-scene-live');  // and the static whale fades out under it
    }
  } catch (e) { kjrGateSceneFail('error', e, true); }
}

function kjrGateSceneGuard(fn) {
  try { fn(); } catch (e) { kjrGateSceneFail('error', e, true); }
}

function kjrGateSceneResize() {
  var R = _kjrGateScene.res;
  if (!R || !R.box) return;
  var W = R.box.clientWidth, H = R.box.clientHeight;
  if (!(W > 0) || !(H > 0)) return;
  R.W = W; R.H = H;
  var c = R.camera;
  c.left = -W / 2; c.right = W / 2; c.top = H / 2; c.bottom = -H / 2;
  c.updateProjectionMatrix();
  R.renderer.setSize(W, H, false);
  kjrGateSceneFit(R);
}

// A hidden tab queues no frames, and the clock restarts on return so the whale carries on from where it was.
function kjrGateSceneVisibility() {
  var S = _kjrGateScene;
  if (S.phase !== 'running' && S.phase !== 'stopping') return;
  if (document.hidden) {
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    S.paused = true;
    S.last = 0;
  } else if (S.paused) {
    S.paused = false;
    S.last = 0;
    S.raf = requestAnimationFrame(kjrGateSceneFrame);
  }
}

// Stops the scene. immediate skips the fade. While the box is still on screen the canvas fades out first and everything is disposed
// 260ms later, once the box is hidden (the case on both hooks) there is nothing to fade and it is all disposed now.
function kjrGateSceneStop(immediate) {
  try {
    var S = _kjrGateScene;
    S.token++; // an import or image still in flight resumes under a stale token and builds nothing
    if (S.timer) { clearTimeout(S.timer); S.timer = 0; }
    if (S.phase === 'running') {
      if (immediate === true || !kjrGateSceneLoadingVisible()) { kjrGateSceneFinalise(); return; }
      S.phase = 'stopping';
      var canvas = S.res && S.res.canvas;
      if (canvas && canvas.classList) canvas.classList.remove('kjr-in');
      S.stopTimer = setTimeout(kjrGateSceneFinalise, KJR_GATE_SCENE_FADE_MS);
    } else if (S.phase === 'stopping') {
      if (immediate === true || !kjrGateSceneLoadingVisible()) kjrGateSceneFinalise();
    } else {
      S.phase = 'idle'; // armed or loading: nothing is built yet
    }
  } catch (e) { kjrGateSceneWarn(e); }
}

function kjrGateSceneFail(reason, err, warn) {
  _kjrGateScene.reason = reason;
  if (warn && err) kjrGateSceneWarn(err);
  kjrGateSceneFinalise();
}

// Frees everything the run built and leaves the static whale as the whole picture. Safe at any point, on a half-built run too.
function kjrGateSceneFinalise() {
  var S = _kjrGateScene, R = S.res;
  S.res = null;
  if (S.timer) { clearTimeout(S.timer); S.timer = 0; }
  if (S.stopTimer) { clearTimeout(S.stopTimer); S.stopTimer = 0; }
  if (S.raf) { try { cancelAnimationFrame(S.raf); } catch (e) { /* nothing to cancel */ } S.raf = 0; }
  if (S.onResize) { try { window.removeEventListener('resize', S.onResize); } catch (e) { /* listener already gone */ } }
  if (S.onVis) { try { document.removeEventListener('visibilitychange', S.onVis); } catch (e) { /* listener already gone */ } }
  S.onResize = null; S.onVis = null;
  S.paused = false; S.last = 0; S.time = 0; S.live = false;
  if (R) {
    ['geometries', 'materials', 'textures'].forEach(function (kind) {
      R.items[kind].forEach(function (obj) {
        try { obj.dispose(); S.stats.disposed[kind]++; } catch (e) { /* best effort, the context is lost below anyway */ }
      });
    });
    if (R.renderer) {
      try { R.renderer.dispose(); S.stats.disposed.renderers++; } catch (e) { /* best effort */ }
      try {
        if (typeof R.renderer.forceContextLoss === 'function') { R.renderer.forceContextLoss(); S.stats.contextLosses++; }
      } catch (e) { /* best effort */ }
    }
    if (R.canvas && R.canvas.parentNode) { try { R.canvas.parentNode.removeChild(R.canvas); } catch (e) { /* already detached */ } }
    if (R.box && R.box.classList) R.box.classList.remove('kjr-scene-live');
  }
  S.phase = 'idle';
}

(function kjrGateSceneInit() {
  window.__gateSceneDebug = {
    info: function () {
      var S = _kjrGateScene, m = S.marks;
      var rel = function (v) { return v && m.shown ? Math.round((v - m.shown) * 10) / 10 : null; };
      return {
        phase: S.phase, reason: S.reason, starts: S.stats.starts, frames: S.stats.frames,
        canvas: !!(S.res && S.res.canvas), contextLosses: S.stats.contextLosses,
        disposed: { geometries: S.stats.disposed.geometries, materials: S.stats.disposed.materials, textures: S.stats.disposed.textures, renderers: S.stats.disposed.renderers },
        startMs: rel(m.start), importedMs: rel(m.imported), builtMs: rel(m.built), firstFrameMs: rel(m.firstFrame)
      };
    }
  };
  // app.js shows the loading state at the end of its own script, before this file has run, so the hook above has not seen it. Pick it up here.
  try { if (kjrGateSceneLoadingVisible()) kjrGateSceneState('kjr-auth-loading'); } catch (e) { kjrGateSceneWarn(e); }
})();

// ═════════════ Polish and leftovers (v3.74) ═════════════
// Redesign Step 6b. Three small features share this section: the holo shine, the focus after a delete and the phone sort. The
// rail's long-press labels sit beside the rail tooltip (kjrNavTouchTips, above) and the ⌘K palette is in app.js, next to Quick Entry.

// ── Holo shine. A pointer-tracked sheen and a slight lean on the card art of the Overview's "Most valuable" and of the card
// inspector (the panel and the sheet), and nowhere else, so a grid or a list never moves under the pointer. One delegated pointermove
// and one pointerleave per host, a frame at a time (requestAnimationFrame), writing custom properties on the art: --kjr-hx and
// --kjr-hy (the pointer, as a percentage of the stage) and --kjr-rx and --kjr-ry (the lean in degrees, KJR_HOLO_TILT at the most
// either way). The look is in styles.css (the Step 6b section). It runs only where there is a hover and a fine pointer and never
// under reduced motion. When either does not hold no listener is attached to the hosts, and both media queries are watched, so a
// change attaches or removes them. The art has will-change only while the pointer is on it (never in the stylesheet).
var KJR_HOLO_TILT = 6;
var KJR_HOLO_HOSTS = ['dash-top', 'kjr-insp-body', 'kjr-insp-sheet-body'];
var KJR_HOLO_STAGE = '.kjr-tile-stage, .kjr-insp-stage';
var KJR_HOLO_ART = '.kjr-tile-art, .kjr-slab, .kjr-insp-card';
var KJR_HOLO_FINE_MQ = '(hover: hover) and (pointer: fine)';
var KJR_HOLO_REDUCED_MQ = '(prefers-reduced-motion: reduce)';
var _kjrHolo = { on: false, cur: null, frame: 0, x: 0, y: 0 };

function kjrHoloWanted() {
  try {
    if (!window.matchMedia) return false;
    return !!window.matchMedia(KJR_HOLO_FINE_MQ).matches && !window.matchMedia(KJR_HOLO_REDUCED_MQ).matches;
  } catch (e) { return false; }
}
function kjrHoloArtOf(stage) {
  return stage && typeof stage.querySelector === 'function' ? stage.querySelector(KJR_HOLO_ART) : null;
}
// The pointer left: the lean and the sheen ease back (the stylesheet transitions them), and will-change goes once they have.
function kjrHoloRelease() {
  if (_kjrHolo.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(_kjrHolo.frame);
  _kjrHolo.frame = 0;
  var c = _kjrHolo.cur;
  if (!c) return;
  _kjrHolo.cur = null;
  var art = c.art;
  if (art.classList) art.classList.remove('is-holo');
  if (art.style && typeof art.style.removeProperty === 'function') { art.style.removeProperty('--kjr-rx'); art.style.removeProperty('--kjr-ry'); }
  setTimeout(function () {
    if (art.style && !(_kjrHolo.cur && _kjrHolo.cur.art === art)) art.style.willChange = '';
  }, 320);
}
function kjrHoloMove(e) {
  if (!e || e.pointerType === 'touch') return; // a finger has no hover, whatever the primary input says
  var t = e.target;
  var stage = t && typeof t.closest === 'function' ? t.closest(KJR_HOLO_STAGE) : null;
  var art = kjrHoloArtOf(stage);
  if (!art) { kjrHoloRelease(); return; }
  if (_kjrHolo.cur && _kjrHolo.cur.art !== art) kjrHoloRelease();
  if (!_kjrHolo.cur) {
    _kjrHolo.cur = { art: art, stage: stage };
    if (art.classList) art.classList.add('is-holo');
    if (art.style) art.style.willChange = 'transform';
  }
  _kjrHolo.x = e.clientX;
  _kjrHolo.y = e.clientY;
  if (!_kjrHolo.frame && typeof requestAnimationFrame === 'function') _kjrHolo.frame = requestAnimationFrame(kjrHoloFrame);
}
function kjrHoloFrame() {
  _kjrHolo.frame = 0;
  var c = _kjrHolo.cur;
  if (!c || !c.stage || typeof c.stage.getBoundingClientRect !== 'function') return;
  var r = c.stage.getBoundingClientRect();
  if (!(r.width > 0) || !(r.height > 0)) return;
  var s = c.art.style;
  if (!s || typeof s.setProperty !== 'function') return;
  var nx = Math.min(1, Math.max(0, (_kjrHolo.x - r.left) / r.width));
  var ny = Math.min(1, Math.max(0, (_kjrHolo.y - r.top) / r.height));
  var rd = function (v) { return Math.round(v * 100) / 100; };
  s.setProperty('--kjr-hx', rd(nx * 100) + '%');
  s.setProperty('--kjr-hy', rd(ny * 100) + '%');
  s.setProperty('--kjr-ry', rd((nx - 0.5) * 2 * KJR_HOLO_TILT) + 'deg');   // the pointer on the right presses the right edge away
  s.setProperty('--kjr-rx', rd(-(ny - 0.5) * 2 * KJR_HOLO_TILT) + 'deg');  // and on the top, the top edge
}
// pointerleave does not bubble, but a capture listener on the host sees it for every descendant. Only the stage in use (or the host
// itself) leaving ends the shine: moving from the art to the stage around it is still the same card.
function kjrHoloLeave(e) {
  var c = _kjrHolo.cur;
  if (!c) return;
  var t = e && e.target;
  if (t === c.stage || t === e.currentTarget) kjrHoloRelease();
}
// Attach to the hosts when a hover and a fine pointer are there and motion is welcome, detach otherwise.
function kjrHoloSync() {
  var want = kjrHoloWanted();
  KJR_HOLO_HOSTS.forEach(function (id) {
    var host = document.getElementById(id);
    if (!host || typeof host.addEventListener !== 'function') return;
    if (want && !host._kjrHoloOn) {
      host._kjrHoloOn = true;
      host.addEventListener('pointermove', kjrHoloMove);
      host.addEventListener('pointerleave', kjrHoloLeave, true);
    } else if (!want && host._kjrHoloOn) {
      host._kjrHoloOn = false;
      host.removeEventListener('pointermove', kjrHoloMove);
      host.removeEventListener('pointerleave', kjrHoloLeave, true);
    }
  });
  if (!want) kjrHoloRelease();
  _kjrHolo.on = want;
  return want;
}
(function kjrHoloInstall() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  kjrHoloSync();
  [KJR_HOLO_FINE_MQ, KJR_HOLO_REDUCED_MQ].forEach(function (q) {
    try {
      var mq = window.matchMedia && window.matchMedia(q);
      if (!mq) return;
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', kjrHoloSync);
      else if (typeof mq.addListener === 'function') mq.addListener(kjrHoloSync);
    } catch (e) { /* no media query support: the shine stays off */ }
  });
})();

// ── Focus after a delete. deleteItem (app.js) asks kjrDeleteFocusPlan, before the row goes, where the row sits in the order the list
// drew, and kjrDeleteFocusRestore, once the list is redrawn, to focus the row that took its place: the one now at the same position,
// else the one before it. Its control is the card name button in the table, the tile in the grid and the Holdings row on a phone,
// whichever of the three is on screen. Nothing left in the list: the page heading, which takes focus without a ring. It only acts
// when the page being deleted from is the one showing, so a delete from an inspector opened on the Overview leaves focus alone, and
// a cancelled delete never gets here. Reads and focuses only, it never writes a row.
function kjrDeleteFocusPlan(table, id) {
  if (table !== 'singles' && table !== 'slabs') return null;
  var page = document.getElementById(table === 'singles' ? 'page-inventory' : 'page-slabs');
  if (!page || !page.classList || !page.classList.contains('active')) return null;
  var order = typeof _kjrInspectOrder === 'object' && _kjrInspectOrder && _kjrInspectOrder[table];
  var at = Array.isArray(order) ? order.map(String).indexOf(String(id)) : -1;
  return at < 0 ? null : { table: table, at: at };
}
// The focusable control for one row id, in whichever view shows it (a hidden view has no client rects).
function kjrDeleteFocusControl(table, id) {
  var want = String(id);
  var zones = KJR_INSP_ZONES[table] || [];
  for (var z = 0; z < zones.length; z++) {
    var zone = document.getElementById(zones[z]);
    if (!zone || typeof zone.querySelectorAll !== 'function') continue;
    var els = zone.querySelectorAll('[data-id]');
    for (var j = 0; j < els.length; j++) {
      if (els[j].getAttribute('data-id') !== want) continue;
      var ctl = typeof els[j].querySelector === 'function' && els[j].querySelector('.kjr-name-btn') || (els[j].tagName === 'BUTTON' ? els[j] : null);
      if (ctl && (typeof ctl.getClientRects !== 'function' || ctl.getClientRects().length > 0)) return ctl;
    }
  }
  return null;
}
function kjrDeleteFocusRestore(plan) {
  if (!plan) return false;
  var order = (typeof _kjrInspectOrder === 'object' && _kjrInspectOrder && _kjrInspectOrder[plan.table]) || [];
  var target = null;
  var tries = [plan.at, plan.at - 1];
  for (var i = 0; i < tries.length && !target; i++) {
    if (tries[i] >= 0 && order[tries[i]] != null) target = kjrDeleteFocusControl(plan.table, order[tries[i]]);
  }
  if (!target) {
    var page = document.getElementById(plan.table === 'singles' ? 'page-inventory' : 'page-slabs');
    target = page && typeof page.querySelector === 'function' ? page.querySelector('.section-title') : null;
    if (target && typeof target.hasAttribute === 'function' && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  }
  if (!target) return false;
  kjrInspectFocusEl(target);
  // The inspector sheet hands focus back to what opened it one frame after it closes, and that can be another row. This runs a
  // frame later (callbacks in one frame run in the order they were asked for) and only puts focus back where it was lost.
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(function () {
      var ae = document.activeElement;
      if (ae === target || target.isConnected === false) return;
      var lost = !ae || ae === document.body || (typeof ae.closest === 'function' && !!ae.closest('.page'));
      if (lost) kjrInspectFocusEl(target);
    });
  }
  return true;
}
// Bulk delete (deleteSelected, app.js) keeps the same rule. Its plan is the position, in the order the list drew, of the first row
// in the selection: every row above it stays, so once the list is redrawn the row at that position is the first kept row at or
// after it, and kjrDeleteFocusRestore falls back to the one before it, then the heading. A selection with none of its rows in the
// drawn order (filtered out of view since it was ticked) plans the heading (at -1). Singles and Slabs only, and only for the page
// showing, like kjrDeleteFocusPlan. Sales has no row rule, kjrBulkBarFocusRescue below covers its bar.
function kjrBulkDeleteFocusPlan(table, ids) {
  if (table !== 'singles' && table !== 'slabs') return null;
  var page = document.getElementById(table === 'singles' ? 'page-inventory' : 'page-slabs');
  if (!page || !page.classList || !page.classList.contains('active')) return null;
  var gone = Object.create(null);
  if (ids && typeof ids.forEach === 'function') ids.forEach(function (id) { gone[String(id)] = true; });
  var order = typeof _kjrInspectOrder === 'object' && _kjrInspectOrder && _kjrInspectOrder[table];
  var list = Array.isArray(order) ? order : [];
  for (var i = 0; i < list.length; i++) { if (gone[String(list[i])]) return { table: table, at: i }; }
  return { table: table, at: -1 };
}
// The bulk bars (Singles, Slabs, Sales, eBay) hide once nothing is selected. When keyboard focus sits on one of their buttons, Clear,
// Delete selected or Move to next status, it would be left on a control that is no longer shown, so it goes to the page heading, which
// takes focus without a ring (tabindex -1, set here when the markup lacks it). It acts only when focus is inside a bar that is hidden.
// The eBay bar calls it through _kjrEbayBulkBarFocus (above), which also stands aside for an open dialog.
var KJR_BULK_PAGES = { singles: 'page-inventory', slabs: 'page-slabs', sales: 'page-sales', ebay: 'page-ebay' };
function kjrBulkBarFocusRescue(table) {
  var bar = document.getElementById('bulk-bar-' + table);
  var ae = document.activeElement;
  if (!bar || !ae || typeof bar.contains !== 'function' || !bar.contains(ae)) return false;
  if (bar.classList && typeof bar.classList.contains === 'function' && bar.classList.contains('show')) return false;
  var page = KJR_BULK_PAGES[table] ? document.getElementById(KJR_BULK_PAGES[table]) : null;
  var heading = page && typeof page.querySelector === 'function' ? page.querySelector('.section-title') : null;
  if (!heading) return false;
  if (typeof heading.hasAttribute === 'function' && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  return kjrInspectFocusEl(heading);
}

// ── A row the app links to: viewSourceItem (app.js, the Sales "↗" button and the Dealer Desk's Singles and Slabs links) and the
// Dealer Desk's focusCoreRow (its Sales link and its fallback). kjrRowOnScreen finds the element for the row id in whichever view
// shows it, the table and its Sold section, the grid tiles or the phone Holdings rows. The table body can still hold the rows the
// list drew before the grid was picked, hidden, so an element counts only when it has client rects. Sales has its one table.
var KJR_ROW_ZONES = { singles: KJR_INSP_ZONES.singles, slabs: KJR_INSP_ZONES.slabs, sales: ['sales-body'] };
function kjrRowOnScreen(table, id) {
  if (id == null || id === '') return null;
  var want = String(id);
  var zones = KJR_ROW_ZONES[table] || [];
  for (var z = 0; z < zones.length; z++) {
    var zone = document.getElementById(zones[z]);
    if (!zone || typeof zone.querySelectorAll !== 'function') continue;
    var els = zone.querySelectorAll('[data-id]');
    for (var j = 0; j < els.length; j++) {
      if (els[j].getAttribute('data-id') !== want) continue;
      if (typeof els[j].getClientRects !== 'function' || els[j].getClientRects().length > 0) return els[j];
    }
  }
  return null;
}
// kjrFlashRow scrolls it to the middle (no smooth scroll with reduced motion) and outlines it for 2.5 seconds, as the list always
// has, and leaves focus where it is, as the list always has. A table or Holdings row keeps the inset outline. A grid tile is
// outlined just outside its edge, because its card stage is a positioned layer that paints over an outline drawn inside the tile.
// A second flash on the same element restarts the 2.5 seconds. Reads, scrolls and styles only.
function kjrFlashRow(el) {
  if (!el || !el.style) return false;
  var reduce = false;
  try { reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduce = false; }
  try { if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); } catch (e2) { /* scrolling is a nicety */ }
  var tile = !!(el.classList && typeof el.classList.contains === 'function' && el.classList.contains('kjr-tile'));
  el.style.outline = '2px solid var(--accent)';
  el.style.outlineOffset = tile ? '2px' : '-2px';
  if (el._kjrFlashTimer) clearTimeout(el._kjrFlashTimer);
  el._kjrFlashTimer = setTimeout(function () { el._kjrFlashTimer = 0; el.style.outline = ''; el.style.outlineOffset = ''; }, 2500);
  return true;
}

// ── Phone sort. At 600px and below, in the list view, the table's headers are hidden, so Singles and Slabs get a labelled "Sort"
// select above the Holdings rows. It sets sortState[table].col and .dir directly and redraws, the same state the desktop headers
// use, so the two always agree: every Holdings redraw calls kjrHoldSortSync, which shows whatever the headers last set, as an
// option when one fits and as "Custom" when none does. [value, label, column, direction]; the last one's column and label depend on
// the table (Date bought on Singles, Date listed on Slabs) and are filled in by kjrHoldSortOptions.
var KJR_HOLD_SORTS = [
  ['recent', 'Recently added', null, 1],
  ['value-desc', 'Value high to low', 'marketPrice', -1],
  ['value-asc', 'Value low to high', 'marketPrice', 1],
  ['cost-desc', 'Cost high to low', 'costPrice', -1],
  ['name-asc', 'Name A to Z', 'name', 1],
  ['date-desc', null, null, -1]
];
function kjrHoldSortOptions(table) {
  return KJR_HOLD_SORTS.map(function (o) {
    if (o[0] !== 'date-desc') return { value: o[0], label: o[1], col: o[2], dir: o[3] };
    return table === 'slabs'
      ? { value: o[0], label: 'Date listed, newest first', col: 'dateListed', dir: -1 }
      : { value: o[0], label: 'Date bought, newest first', col: 'datePurchased', dir: -1 };
  });
}
// The option the current sort is, or 'custom' when it is none of them (a column the desktop headers can sort that the select has no
// entry for, or an order the other way round).
function kjrHoldSortValue(table) {
  var s = typeof sortState === 'object' && sortState ? sortState[table] : null;
  if (!s || !s.col) return 'recent';
  var dir = s.dir === -1 ? -1 : 1;
  var opts = kjrHoldSortOptions(table);
  for (var i = 0; i < opts.length; i++) { if (opts[i].col && opts[i].col === s.col && opts[i].dir === dir) return opts[i].value; }
  return 'custom';
}
// Puts the select in step with sortState: its value, and a disabled "Custom" entry only while the sort is not one of the options.
function kjrHoldSortSync(table) {
  var sel = document.getElementById(table + '-sort');
  if (!sel) return false;
  var v = kjrHoldSortValue(table);
  var custom = null;
  var opts = sel.options || [];
  for (var i = 0; i < opts.length; i++) { if (opts[i].value === 'custom') custom = opts[i]; }
  if (v === 'custom' && !custom && typeof document.createElement === 'function') {
    custom = document.createElement('option');
    custom.value = 'custom';
    custom.textContent = 'Custom';
    custom.disabled = true;
    sel.appendChild(custom);
  } else if (v !== 'custom' && custom) {
    if (typeof custom.remove === 'function') custom.remove(); else if (typeof sel.removeChild === 'function') sel.removeChild(custom);
  }
  if (sel.value !== v) sel.value = v;
  return true;
}
// The select's onchange. Anything that is not one of the options (the Custom entry, a stale value) changes nothing.
function kjrHoldSortSet(table, value) {
  if (table !== 'singles' && table !== 'slabs') return false;
  var pick = null;
  kjrHoldSortOptions(table).forEach(function (o) { if (o.value === value) pick = o; });
  if (!pick || typeof sortState !== 'object' || !sortState || !sortState[table]) return false;
  sortState[table].col = pick.col;
  sortState[table].dir = pick.dir;
  if (table === 'singles') renderSingles(); else renderSlabs();
  return true;
}
