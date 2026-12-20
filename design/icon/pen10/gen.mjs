import fs from "fs";
const SQ=(()=>{let p=[];for(let i=0;i<96;i++){const t=i/96*Math.PI*2,c=Math.cos(t),n=Math.sin(t),f=(v)=>Math.sign(v)*Math.pow(Math.abs(v),2/5.2);p.push((50+50*f(c)).toFixed(2)+" "+(50+50*f(n)).toFixed(2))}return "M"+p.join("L")+"Z"})();
const NIB="M50 91C47.5 80 34 63 30 49C27 38 30 27 37 20L63 20C70 27 73 38 70 49C66 63 52.500 80 50 91Z";
const wrap=(u,inner,defs="")=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="${u}q"><path d="${SQ}"/></clipPath>
<linearGradient id="${u}gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".45" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></linearGradient>
<linearGradient id="${u}rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".4" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity=".16"/></linearGradient>
${defs}</defs><g clip-path="url(#${u}q)">${inner}<path d="${SQ}" fill="url(#${u}gloss)"/></g><path d="${SQ}" fill="none" stroke="url(#${u}rim)" stroke-width=".9"/></svg>`;
const L=[];
// 1 Obsidian + champagne gold nib
L.push(["Obsidian Gold",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/><ellipse cx="50" cy="96" rx="36" ry="12" fill="#e9b949" opacity=".22" filter="url(#${u}bl)"/>
<g filter="url(#${u}sh)"><path d="${NIB}" fill="url(#${u}au)"/></g>
<path d="M37 20L63 20C64 21.5 65.200 23 66 24.800L34 24.800C34.800 23 36 21.500 37 20Z" fill="#fff" opacity=".35"/>
<path d="M50 53V91" stroke="#0b0a0d" stroke-width="2.100" stroke-linecap="round"/><circle cx="50" cy="51.500" r="4.200" fill="#0b0a0d"/>
<path d="M33.500 46C35 56 44 68 49 83" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.100" stroke-linecap="round"/>
<path d="M66.500 46C65 56 56 68 51 83" fill="none" stroke="#5a3a0a" stroke-opacity=".35" stroke-width="1" stroke-linecap="round"/>`,
`<radialGradient id="${u}bg" cx=".5" cy=".25" r=".95"><stop offset="0" stop-color="#2b2a31"/><stop offset=".6" stop-color="#131217"/><stop offset="1" stop-color="#070709"/></radialGradient>
<linearGradient id="${u}au" x1="0" y1="0" x2="1" y2=".6"><stop offset="0" stop-color="#fff4c9"/><stop offset=".28" stop-color="#e8c36a"/><stop offset=".55" stop-color="#b98a2e"/><stop offset=".78" stop-color="#f1d58b"/><stop offset="1" stop-color="#8d6119"/></linearGradient>
<filter id="${u}sh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity=".6"/></filter><filter id="${u}bl"><feGaussianBlur stdDeviation="5"/></filter>`))("a")]);
// 2 Line + nib touching a swash
L.push(["Linie",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/>
<path d="M0 80C22 80 34 80 49 79C63 78 70 66 82 66C90 66 96 70 100 74" fill="none" stroke="url(#${u}ln)" stroke-width="2.200" stroke-linecap="round"/>
<g transform="translate(50 79) scale(.62) translate(-50 -91)" filter="url(#${u}sh)"><path d="${NIB}" fill="url(#${u}wh)"/><path d="M50 53V91" stroke="#16224a" stroke-width="2" stroke-linecap="round"/><circle cx="50" cy="51.500" r="4" fill="#16224a"/></g>
<circle cx="50" cy="79" r="2.400" fill="#ff7a59"/>`,
`<linearGradient id="${u}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a3f8f"/><stop offset="1" stop-color="#0f1736"/></linearGradient>
<linearGradient id="${u}wh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#cfd6f2"/></linearGradient>
<linearGradient id="${u}ln" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff7a59" stop-opacity="0"/><stop offset=".5" stop-color="#ff7a59"/><stop offset="1" stop-color="#ffc66b"/></linearGradient>
<filter id="${u}sh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="2.500" stdDeviation="2.500" flood-color="#000" flood-opacity=".45"/></filter>`))("b")]);
// 3 Aurora glass nib
L.push(["Aurora Glas",(u=>wrap(u,`<rect width="100" height="100" fill="#10091f"/>
<g filter="url(#${u}bl)"><circle cx="24" cy="26" r="30" fill="#ff7a3d"/><circle cx="80" cy="34" r="30" fill="#ff3d8b"/><circle cx="52" cy="82" r="34" fill="#5b4bff"/><circle cx="22" cy="80" r="20" fill="#19c3d6"/></g>
<g clip-path="url(#${u}n)"><g filter="url(#${u}bl2)" opacity=".95"><circle cx="30" cy="30" r="26" fill="#ffd9a0"/><circle cx="74" cy="40" r="22" fill="#ffb3e0"/><circle cx="52" cy="84" r="28" fill="#b9b1ff"/></g><path d="${NIB}" fill="#fff" opacity=".22"/></g>
<path d="${NIB}" fill="none" stroke="url(#${u}st)" stroke-width="1.300"/>
<path d="M50 54V90" stroke="#fff" stroke-opacity=".75" stroke-width="1.600" stroke-linecap="round"/><circle cx="50" cy="51.500" r="4" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="1.400"/>`,
`<filter id="${u}bl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="11"/></filter><filter id="${u}bl2" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter><clipPath id="${u}n"><path d="${NIB}"/></clipPath>
<linearGradient id="${u}st" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity=".7"/></linearGradient>`))("c")]);
// 4 Nib + falling ink drop
L.push(["Tropfen",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/>
<g filter="url(#${u}sh)"><g transform="translate(50 66) scale(.76) translate(-50 -91)"><path d="${NIB}" fill="url(#${u}wh)"/><path d="M50 53V91" stroke="#0c2c2b" stroke-width="2" stroke-linecap="round"/><circle cx="50" cy="51.500" r="4" fill="#0c2c2b"/></g></g>
<g filter="url(#${u}sh2)"><path d="M50 74C54.500 79 58 83 58 87A8 8 0 0 1 42 87C42 83 45.500 79 50 74Z" fill="url(#${u}dr)"/></g>
<ellipse cx="46.600" cy="86" rx="1.300" ry="2.600" fill="#fff" opacity=".65" transform="rotate(14 46.800 94)"/>`,
`<radialGradient id="${u}bg" cx=".5" cy=".2" r="1"><stop offset="0" stop-color="#14877f"/><stop offset=".7" stop-color="#0a3a3a"/><stop offset="1" stop-color="#05211f"/></radialGradient>
<linearGradient id="${u}wh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#bfe4de"/></linearGradient>
<linearGradient id="${u}dr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9a6b"/><stop offset="1" stop-color="#ff3d6e"/></linearGradient>
<filter id="${u}sh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity=".5"/></filter><filter id="${u}sh2"><feDropShadow dx="0" dy="1.500" stdDeviation="1.500" flood-color="#ff3d6e" flood-opacity=".5"/></filter>`))("d")]);
// 5 Fountain pen diagonal
L.push(["Füller",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/>
<g transform="translate(50 50) rotate(42) scale(1.2) translate(-50 -48)" filter="url(#${u}sh)">
<rect x="42.500" y="6" width="15" height="44" rx="7.500" fill="url(#${u}bar)"/>
<rect x="42.500" y="9" width="15" height="2.600" fill="url(#${u}au)" opacity=".95"/>
<rect x="42.500" y="45" width="15" height="3" fill="url(#${u}au)"/>
<path d="M43.500 48H56.500L54.200 66H45.800Z" fill="url(#${u}grip)"/>
<path d="M45.800 66H54.200L50.500 85.500H49.500Z" fill="url(#${u}au)"/>
<path d="M50 70V85.500" stroke="#3a2406" stroke-width="1" stroke-linecap="round"/><circle cx="50" cy="69" r="1.800" fill="#3a2406"/>
<rect x="45" y="8" width="2.200" height="38" rx="1.100" fill="#fff" opacity=".28"/></g>`,
`<linearGradient id="${u}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6efe3"/><stop offset="1" stop-color="#ddd0ba"/></linearGradient>
<linearGradient id="${u}bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1c2d6b"/><stop offset=".35" stop-color="#3452b8"/><stop offset="1" stop-color="#0e1740"/></linearGradient>
<linearGradient id="${u}grip" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2a2c33"/><stop offset=".4" stop-color="#555965"/><stop offset="1" stop-color="#16171b"/></linearGradient>
<linearGradient id="${u}au" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#e6bf6a"/><stop offset=".4" stop-color="#fff0c0"/><stop offset="1" stop-color="#a77a24"/></linearGradient>
<filter id="${u}sh" x="-40%" y="-20%" width="180%" height="150%"><feDropShadow dx="1.500" dy="3" stdDeviation="2" flood-color="#2b1f08" flood-opacity=".4"/></filter><filter id="${u}bl"><feGaussianBlur stdDeviation="3"/></filter>`))("e")]);
// 6 Facets
{const P=(a,c)=>`<polygon points="${a}" fill="${c}"/>`;
L.push(["Facetten",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/><g filter="url(#${u}sh)" stroke-linejoin="round">
${P("50,91 30,49 50,53","#8d7bff")}${P("30,49 37,20 50,53","#b7aaff")}${P("37,20 50,20 50,53","#e3dcff")}${P("50,20 63,20 50,53","#9f8dff")}${P("63,20 70,49 50,53","#6c58ec")}${P("70,49 50,91 50,53","#4a38c4")}</g>
<path d="M50 20V53" stroke="#fff" stroke-opacity=".35" stroke-width=".5"/>`,
`<radialGradient id="${u}bg" cx=".5" cy=".3" r=".9"><stop offset="0" stop-color="#1d1840"/><stop offset="1" stop-color="#08061a"/></radialGradient>
<filter id="${u}sh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="3.500" flood-color="#6c58ec" flood-opacity=".5"/></filter>`))("f")])}
// 7 Enso + seal
L.push(["Enso",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/>
<circle cx="50" cy="50" r="27" fill="none" stroke="url(#${u}ink)" stroke-width="8.500" stroke-linecap="round" stroke-dasharray="150 20" transform="rotate(-62 50 50)"/>
<circle cx="50" cy="50" r="27" fill="none" stroke="#111" stroke-width="2.500" stroke-linecap="round" stroke-dasharray="40 130" transform="rotate(10 50 50)" opacity=".5"/>
<g transform="translate(50 50) scale(.27) translate(-50 -55)"><path d="${NIB}" fill="#d8402f"/><path d="M50 53V91" stroke="#f5eee0" stroke-width="3.400" stroke-linecap="round"/><circle cx="50" cy="51.500" r="6" fill="#f5eee0"/></g>`,
`<linearGradient id="${u}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7f1e4"/><stop offset="1" stop-color="#e5dac4"/></linearGradient>
<linearGradient id="${u}ink" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d0d10"/><stop offset=".6" stop-color="#2a2a32"/><stop offset="1" stop-color="#6b6b74"/></linearGradient>`))("g")]);
// 8 Negative-space nib in disc
L.push(["Negativ",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/>
<circle cx="50" cy="50" r="33" fill="none" stroke="#fff" stroke-opacity=".1" stroke-width="1"/>
<g filter="url(#${u}sh)"><circle cx="50" cy="50" r="28.500" fill="url(#${u}d)"/></g>
<g transform="translate(50 50) scale(.62) translate(-50 -55.500)"><path d="${NIB}" fill="url(#${u}bg2)"/><path d="M50 53V91" stroke="#f9e9d9" stroke-width="3" stroke-linecap="round"/><circle cx="50" cy="51.500" r="5" fill="#f9e9d9"/></g>`,
`<linearGradient id="${u}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a45"/><stop offset=".55" stop-color="#f23f6c"/><stop offset="1" stop-color="#8a2be2"/></linearGradient>
<linearGradient id="${u}bg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e8501f"/><stop offset="1" stop-color="#a21c7a"/></linearGradient>
<linearGradient id="${u}d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffdfb"/><stop offset="1" stop-color="#f9e2d3"/></linearGradient>
<filter id="${u}sh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#4a0d3a" flood-opacity=".45"/></filter>`))("h")]);
// 9 Monoline double-stroke nib
L.push(["Monoline",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/><circle cx="50" cy="50" r="40" fill="url(#${u}glow)"/>
<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round"><path d="${NIB}" stroke-width="2.600"/>
<path d="M50 91C48.500 83 40 72 36.500 62M50 91C51.500 83 60 72 63.500 62" stroke-width="1.300" stroke-opacity=".6" transform="translate(0 -8) translate(0 8)"/>
<path d="M50 54.500V91" stroke-width="2.600"/><circle cx="50" cy="51" r="4.400" stroke-width="2.200"/><path d="M33 26H67" stroke-width="1.300" stroke-opacity=".55"/></g>
<path d="M78 20l1.600 4.400 4.400 1.600-4.400 1.600L78 32l-1.600-4.400L72 26l4.400-1.600Z" fill="#fff" opacity=".9"/>`,
`<linearGradient id="${u}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f7bff"/><stop offset="1" stop-color="#1a2a8c"/></linearGradient>
<radialGradient id="${u}glow"><stop offset="0" stop-color="#9fb8ff" stop-opacity=".45"/><stop offset="1" stop-color="#9fb8ff" stop-opacity="0"/></radialGradient>`))("i")]);
// 10 Paper + swash + small nib
L.push(["Papier",(u=>wrap(u,`<rect width="100" height="100" fill="url(#${u}bg)"/>
<g transform="rotate(-7 50 50)" filter="url(#${u}sh)"><path d="M24 17H62L77 32V83H24Z" fill="url(#${u}pp)"/><path d="M62 17V32H77Z" fill="#cfc6b2"/></g>
<path d="M33 66C41 54 47 74 54 62C60 51 62 58 70 52" fill="none" stroke="#0f6b5c" stroke-width="2.600" stroke-linecap="round" transform="rotate(-7 50 50)"/>
<g transform="translate(68 52) rotate(34) scale(.38) translate(-50 -91)" filter="url(#${u}sh2)"><path d="${NIB}" fill="url(#${u}au)"/><path d="M50 53V91" stroke="#3a2406" stroke-width="3" stroke-linecap="round"/><circle cx="50" cy="51.500" r="5" fill="#3a2406"/></g>`,
`<linearGradient id="${u}bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1f7a68"/><stop offset="1" stop-color="#0a3a33"/></linearGradient>
<linearGradient id="${u}pp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffdf6"/><stop offset="1" stop-color="#eee7d6"/></linearGradient>
<linearGradient id="${u}au" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0c0"/><stop offset=".5" stop-color="#d9a940"/><stop offset="1" stop-color="#8d6119"/></linearGradient>
<filter id="${u}sh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#00110d" flood-opacity=".5"/></filter><filter id="${u}sh2" x="-60%" y="-60%" width="220%" height="220%"><feDropShadow dx="1" dy="2.500" stdDeviation="2" flood-color="#00110d" flood-opacity=".55"/></filter>`))("j")]);
fs.mkdirSync("svg",{recursive:true});
L.forEach(([n,f],i)=>fs.writeFileSync(`svg/${String(i+1).padStart(2,"0")}.svg`,f));
fs.writeFileSync("sheet.html",`<body style="margin:0;background:#0d0e12;color:#ccc;font:14px sans-serif;display:grid;grid-template-columns:repeat(5,300px);gap:26px;padding:30px">${L.map(([n,f],i)=>`<div style="text-align:center"><div style="width:300px;height:300px">${f}</div>${i+1} ${n}</div>`).join("")}</body>`);
