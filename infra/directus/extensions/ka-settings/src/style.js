// Colours, type and corners come from the Data Studio theme, so the page follows its light and dark mode.
export const CSS = `
.kas{--line:var(--theme--border-color-subdued);--soft:var(--theme--foreground);--ink:var(--theme--foreground-accent);
  --hot:var(--theme--primary);--r:var(--theme--border-radius);padding:0 var(--content-padding,32px);min-height:calc(100dvh - 61px);display:flex;flex-direction:column;color:var(--theme--foreground)}
.kas *{box-sizing:border-box}
.kas>*{width:100%;max-width:1016px}
.kas-bar{position:sticky;top:0;z-index:3;background:var(--theme--background);padding:12px 0;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.kas-find{flex:1 1 260px;position:relative}
.kas input,.kas textarea,.kas select{font:inherit;color:var(--ink);background:var(--theme--form--field--input--background);border:1px solid var(--theme--form--field--input--border-color);border-radius:var(--r);padding:0 12px;height:40px;width:100%;outline:none}
.kas textarea{height:auto;padding:9px 12px;line-height:1.6;resize:vertical}
.kas input:focus-visible,.kas textarea:focus-visible,.kas select:focus-visible{border-color:var(--hot);box-shadow:0 0 0 2px color-mix(in srgb,var(--hot) 25%,transparent)}
.kas button:focus-visible,.kas-nav a:focus-visible{outline:2px solid var(--hot);outline-offset:2px}
.kas input[type=number]{text-align:right;font-variant-numeric:tabular-nums}
.kas-chips{display:flex;gap:6px}
.kas-chip{height:40px;padding:0 14px;border-radius:var(--r);border:1px solid var(--line);color:var(--theme--foreground);font-weight:600;white-space:nowrap}
.kas-chip[aria-pressed=true]{background:var(--theme--primary-background);border-color:var(--hot);color:var(--hot)}
.kas h2{font-size:24px;line-height:32px;font-weight:700;color:var(--ink);margin:40px 0 0;scroll-margin-top:76px}
.kas h3{font-size:16px;font-weight:700;color:var(--ink);margin:22px 0 4px;scroll-margin-top:76px}
.kas h4{font-size:14px;font-weight:600;color:var(--soft);margin:18px 0 0}
.kas-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(200px,340px);gap:6px 28px;padding:9px 0;min-height:58px;border-bottom:1px solid var(--line);align-items:center}
.kas-row.wide{grid-template-columns:minmax(0,1fr)}
.kas-name{font-weight:600;color:var(--ink);line-height:1.45}
.kas-help{color:var(--soft);font-size:13px;line-height:1.55;margin-top:2px;max-width:62ch}
.kas-note{color:var(--soft);font-size:13px;line-height:1.5;display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline}
.kas-tag{font-size:12px;font-weight:700;padding:1px 7px;border-radius:4px;margin-left:8px;white-space:nowrap;display:inline-block}
.kas-tag.edit{background:var(--theme--warning-background);color:var(--theme--warning-accent,var(--theme--warning))}
.kas-tag.wait{background:var(--theme--primary-background);color:var(--hot)}
.kas-ctl{display:flex;flex-direction:column;gap:5px;align-items:stretch}
.kas-row:not(.wide) .kas-ctl>.kas-note,.kas-row:not(.wide) .kas-bad{justify-content:flex-end;text-align:right}
.kas-num{display:flex;align-items:center;gap:8px;justify-content:flex-end}
.kas-num input{width:130px}
.kas-num span{min-width:2.6em;color:var(--soft)}
.kas-switch{align-self:flex-end;display:inline-flex;align-items:center;gap:10px;height:40px;font-weight:600;color:var(--soft)}
.kas-switch i{width:46px;height:26px;border-radius:13px;background:var(--theme--border-color-accent,var(--theme--border-color));position:relative;transition:background .15s}
.kas-switch i:after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:transform .15s}
.kas-switch[aria-checked=true]{color:var(--ink)}
.kas h2+h3{margin-top:10px}
.kas-bar+section h2,.kas-bar+p+section h2{margin-top:16px}
.kas-switch[aria-checked=true] i{background:var(--hot)}
.kas-switch[aria-checked=true] i:after{transform:translateX(20px)}
.kas-link{color:var(--hot);font-weight:600;font-size:13px}
.kas-link:hover{text-decoration:underline}
.kas-bad{color:var(--theme--danger);font-size:13px;font-weight:600}
.kas-table{border-collapse:collapse}
.kas-table th{font-size:13px;font-weight:600;color:var(--soft);text-align:left;padding:0 8px 6px 0;white-space:nowrap}
.kas-table td{padding:0 8px 8px 0;width:132px;min-width:92px}
.kas-table td.x{min-width:0;width:auto;white-space:nowrap}
.kas-scroll{overflow-x:auto}
.kas-weights{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.kas-weights label{font-size:13px;color:var(--soft);display:block}
.kas-weights label.long{grid-column:span 2}
.kas-item{border:1px solid var(--line);border-radius:var(--r);padding:14px;margin-bottom:10px}
.kas-item>.kas-link{margin-top:10px}
.kas>.kas-foot{max-width:none;width:auto;align-self:stretch}
.kas-foot{position:sticky;bottom:0;z-index:4;margin:auto calc(-1*var(--content-padding,32px)) 0;padding:14px var(--content-padding,32px);background:var(--theme--background);border-top:1px solid var(--theme--border-color);display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center}
.kas-foot b{color:var(--ink)}
.kas-foot .grow{flex:1 1 220px}
.kas-btn{height:42px;padding:0 20px;border-radius:var(--r);font-weight:700;background:var(--hot);color:#fff}
.kas-btn:disabled{opacity:.5;cursor:default}
.kas-btn.plain{background:transparent;color:var(--theme--foreground);border:1px solid var(--theme--border-color)}
.kas-box{border:1px solid var(--theme--border-color);border-radius:var(--r);padding:20px 22px;margin:16px 0 4px;background:var(--theme--background-subdued)}
.kas-box h2{margin:0 0 8px;font-size:20px;line-height:28px}
.kas-box pre{font:inherit;white-space:pre-wrap;line-height:1.7;margin:0 0 14px;max-height:260px;overflow:auto}
.kas-form{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
.kas-form label{font-size:13px;font-weight:600;color:var(--ink)}
.kas-form input{width:170px;margin-top:4px;text-transform:uppercase;letter-spacing:.08em}
.kas-code{font-weight:800;letter-spacing:.12em;color:var(--hot);user-select:all}
.kas-diff{margin:0 0 14px;padding:0;list-style:none}
.kas-diff li{padding:5px 0;border-bottom:1px solid var(--line)}
.kas>section:last-of-type{padding-bottom:64px}
.kas-empty{padding:56px 0;color:var(--soft)}
.kas-nav{padding:12px}
.kas-nav a{display:flex;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:var(--r);color:var(--theme--navigation--list--foreground,var(--theme--foreground));font-weight:700;cursor:pointer}
.kas-nav a.sub{padding-left:24px;font-weight:500}
.kas-nav a:hover{background:var(--theme--navigation--list--background-hover,var(--theme--background-accent))}
.kas-nav em{font-style:normal;font-size:12px;font-weight:700;color:var(--hot)}
@media (max-width:700px){.kas h2,.kas h3{scroll-margin-top:128px}.kas-row:not(.flip){grid-template-columns:minmax(0,1fr)}.kas-row.flip{grid-template-columns:minmax(0,1fr) auto}.kas-row.flip .kas-switch{align-self:flex-end}.kas-row:not(.wide) .kas-ctl>.kas-note{justify-content:flex-start;text-align:left}.kas-num{justify-content:flex-start}}
@media (prefers-reduced-motion:reduce){.kas *{transition:none!important}}
`;
