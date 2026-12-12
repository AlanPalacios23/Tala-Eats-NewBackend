// Shared Mini App visual system. Static same-origin CSS; no external assets.
export const workspaceCSS=`
:root{--te-accent:var(--te-text);--te-accent-ink:var(--te-bg);--te-bg:var(--tg-theme-bg-color,#121212);--te-surface:var(--tg-theme-secondary-bg-color,#222);--te-text:var(--tg-theme-text-color,#fff);--te-muted:var(--tg-theme-hint-color,#aaa);--te-border:color-mix(in srgb,var(--te-text) 14%,transparent);--te-radius:18px}
main{max-width:640px;padding: max(18px,env(safe-area-inset-top)) 14px max(24px,env(safe-area-inset-bottom))}
header{padding:4px 0 14px;border-bottom:1px solid var(--te-border)}
.brand{font-size:22px;letter-spacing:-.6px}.brand::before{display:none}
.pill{font-size:11px;white-space:nowrap;border-color:var(--te-border);color:var(--te-muted)}
h1{font-size:clamp(24px,6vw,32px);line-height:1.18;margin:20px 0 6px;letter-spacing:-.7px}
#status{margin:0 0 18px;min-height:1.5em}
.panel{padding:16px;border-radius:var(--te-radius);border:1px solid var(--te-border);box-shadow:none}
.panel h2{font-size:18px;line-height:1.3;margin:0 0 12px}.panel h3{font-size:16px;line-height:1.35;margin:0 0 6px}
button{min-height:44px;line-height:1.25;touch-action:manipulation}
.panel button,.panel button:first-of-type{background:transparent;color:var(--te-text);border:1px solid var(--te-border);border-radius:14px;min-height:48px;box-shadow:none}
.panel button.primary,.panel button.primary:first-of-type,.customer-flow button:not(.secondary):not(.nav-chip){background:var(--te-accent);color:var(--te-accent-ink);border-color:transparent;font-weight:700}
.panel button.secondary,.panel button.secondary:first-of-type{background:transparent;color:var(--te-text);border:1px solid var(--te-border)}
.panel button.danger{color:var(--te-text);border-color:#d52d4a88;background:transparent}
button:disabled{opacity:.55;cursor:default}button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--te-accent);outline-offset:3px}
.workspace-nav{display:flex;gap:8px;overflow-x:auto;scrollbar-width:thin;padding:2px 0 10px;align-items:center}
.workspace-nav button{flex:0 0 auto;border-radius:999px;padding:10px 14px;font-size:13px;background:var(--te-surface)}
.workspace-nav button[aria-current=true]{border-color:var(--te-accent);font-weight:700}
.workspace-section{scroll-margin-top:12px}
.operator-list{display:grid;gap:12px;margin-top:12px}.operator-list .order-card{margin:0;padding:14px;border:1px solid var(--te-border);border-radius:16px;background:var(--te-bg)}
.operator-list .order-card p{margin:6px 0}.operator-list input{min-height:48px;font-size:16px}
.operator-summary{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;padding:12px;background:var(--te-bg);border:1px solid var(--te-border);border-radius:14px}
.order-status{font-weight:750}.operator-empty{padding:18px 8px;text-align:center;color:var(--te-muted)}
.operator-list .operator-note{font-size:13px;color:var(--te-muted)}
.customer-flow>div:not(.workspace-nav){display:grid;gap:14px}.customer-flow .order-card{background:var(--te-bg);border-color:var(--te-border)}
.customer-flow .order-card .order-line{align-items:baseline}.customer-flow .order-card .order-line:last-of-type{margin-top:4px}
.customer-flow .progress{padding:10px 0}.customer-flow .progress li{line-height:1.35}
.customer-flow .route-controls button{min-width:72px}
.catalog-grid{gap:10px}.food-body{padding:12px;gap:8px}.food-art{background:var(--te-bg);border-bottom:1px solid var(--te-border)}
.food-card{border-color:var(--te-border);box-shadow:none}.food-body h2{font-size:15px}.food-meta{line-height:1.45}
.catalog-search input{font-size:16px}.catalog-tools{gap:6px}.catalog-sticky{bottom:max(8px,env(safe-area-inset-bottom))}
.lab-footer{font-size:12px;line-height:1.5;color:var(--te-muted);border-top:1px solid var(--te-border);padding-top:14px;margin-top:22px}
.operator-workspace{padding:16px}.operator-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(82px,1fr));gap:8px}.operator-metric{min-width:0;display:grid;gap:6px;background:var(--te-bg);border:1px solid var(--te-border);border-radius:14px;padding:12px}.operator-metric .muted{font-size:12px;line-height:1.3}.metric-value{font-size:23px;line-height:1.2;font-variant-numeric:tabular-nums}.operator-filters{display:flex;gap:6px;overflow-x:auto;padding:3px 0 8px}.operator-filters button,.operator-filters button:first-of-type{width:auto;flex:none;min-height:44px;margin:0;padding:9px 12px;font-size:13px;border-radius:999px}.operator-filters button[aria-pressed=true]{border-color:var(--te-accent);background:var(--te-bg);font-weight:750}.operator-order-list{display:grid;gap:12px}.operator-order-list [hidden]{display:none!important}.order-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.order-card-head h3{margin:0}.state-tag{display:inline-flex;align-items:center;border:1px solid var(--te-border);border-radius:999px;padding:6px 9px;font-size:12px;font-weight:700;line-height:1.2}.state-new{border-color:#d52d4a88}.state-working{border-color:#d6a64b99}.state-ready{border-color:#279b6999}.operator-note{color:var(--te-muted);font-size:13px}.operator-list .order-card h3{margin:0}.operator-list .order-card input{margin-top:14px}
.fulfillment-modes{display:grid;grid-template-columns:1fr 1fr;gap:8px}.fulfillment-modes button,.fulfillment-modes button:first-of-type{margin:0;min-height:50px;font-weight:650}.fulfillment-modes button[aria-pressed=true]{border:2px solid var(--te-accent);background:var(--te-bg);font-weight:750}.customer-flow .workspace-section{min-width:0}
.customer-flow .fulfillment-modes button{min-width:0;overflow-wrap:anywhere}.customer-flow[aria-busy=true] .workspace-nav{opacity:.7}
@media(max-width:360px){main{padding-inline:12px}.panel{padding:12px}.brand{font-size:22px}.food-body{padding:9px}.food-qty{grid-template-columns:40px 1fr 40px}}
.operator-metric{min-height:78px}.operator-summary{gap:8px}.operator-workspace .order-card{padding:12px}.operator-workspace .order-card h3{overflow-wrap:anywhere}.operator-workspace .order-card-head{align-items:center}.operator-workspace .state-tag{max-width:100%;white-space:normal}.catalog-single .food-detail-panel{grid-column:1/-1}.catalog-single .food-photo-trigger{min-width:0}.customer-flow .order-line{gap:8px}.customer-flow .order-line>*{min-width:0;overflow-wrap:anywhere}.panel button:focus-visible,summary:focus-visible{outline:2px solid var(--te-text);outline-offset:2px}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
`;

export const compactWorkspaceCSS=`
:root{--tg-theme-bg-color:#121212;--tg-theme-text-color:#fff;--tg-theme-secondary-bg-color:#222;--tg-theme-hint-color:#aaa}
@media(prefers-color-scheme:light){:root{--tg-theme-bg-color:#f8f8fa;--tg-theme-text-color:#202126;--tg-theme-secondary-bg-color:#fff;--tg-theme-hint-color:#5f626b}}
#close{background:transparent;color:var(--te-text);border:1px solid var(--te-border);font-weight:650}
.order-details{margin:12px 0;border-top:1px solid var(--te-border);border-bottom:1px solid var(--te-border);padding:2px 0}
.order-details summary{min-height:44px;cursor:pointer;padding:12px 0;font-size:14px;font-weight:650;line-height:1.4}
.order-details summary:focus-visible{outline:2px solid var(--te-accent);outline-offset:3px}
.order-details[open] summary{margin-bottom:6px}
.customer-flow .order-total{padding-top:12px;font-size:17px}
.catalog-single{grid-template-columns:minmax(0,1fr)}.catalog-single .food-card{display:grid;grid-template-columns:minmax(80px,34%) minmax(0,1fr)}.catalog-single .food-art{height:100%;min-height:100px;aspect-ratio:auto;border:0;border-right:1px solid var(--te-border)}.catalog-single .food-body{min-width:0}.catalog-single .food-price{font-size:20px}
@media(max-width:330px){.catalog-single .food-card{grid-template-columns:1fr}.catalog-single .food-art{height:auto;aspect-ratio:3/1}}
`;

export const commercialCatalogCSS=`.food-art{position:relative;overflow:hidden}.food-photo{width:100%;height:100%;position:absolute;inset:0;object-fit:cover}.food-description summary{min-height:44px;display:flex;align-items:center;font-size:13px;cursor:pointer;font-weight:650}.food-description p{overflow-wrap:anywhere;padding:0 0 8px}.food-description summary:focus-visible{outline:2px solid var(--te-accent);outline-offset:2px}`;

export const restaurantDirectoryCSS=`.restaurant-directory{display:grid;gap:12px}.restaurant-directory h2{font-size:20px;margin:4px 0}.restaurant-card{background:var(--te-surface);border:1px solid var(--te-border);border-radius:18px;padding:16px;display:grid;gap:8px}.restaurant-card h3,.restaurant-card h2{font-size:18px;margin:0;overflow-wrap:anywhere}.restaurant-card button{min-height:48px}.restaurant-card .food-meta{line-height:1.45}`;

// UX09 shared workspace polish, without changing existing controls or transport.
