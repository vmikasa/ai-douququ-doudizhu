const paths={
 plus:'M12 5v14M5 12h14', copy:'M8 8h12v13H8zM16 5V3H4v13h1',
 play:'M6 4l13 8-13 8Z', pause:'M8 5v14M16 5v14',
 next:'M6 5l9 7-9 7ZM18 5v14',prev:'M18 5l-9 7 9 7ZM6 5v14',
 history:'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
 card:'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM2 9h20M6 15h3',
 user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21q0-7 8-7t8 7',
 invite:'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21q0-7 8-7 5 0 7 4M19 8v6m-3-3h6',
 robot:'M12 7V3H9M6 7h12q3 0 3 3v7q0 3-3 3H6q-3 0-3-3v-7q0-3 3-3M8.5 12v2m7-2v2M1 12v3m22-3v3',
 edit:'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
 book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
 close:'M5 5l14 14M19 5L5 19',more:'M5 12h.1m6.9 0h.1m6.9 0h.1',
 down:'M6 9l6 6 6-6',right:'M9 6l6 6-6 6', back:'M19 12H5m6-6-6 6 6 6',
 bulb:'M9 21h6M9 17c0-3-4-4-4-8a7 7 0 1 1 14 0c0 4-4 5-4 8z',
 save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',lock:'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M8 10V7a4 4 0 0 1 8 0v3M12 14v3',
 spark:'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9M19 2v6M16 5h6',
 list:'M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1',
 check:'M4 12l5 5L20 6', gear:'M4 6h16M4 18h16M8 3v6m8 6v6',
}
export const icon=name=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name]+'"/></svg>'
const ink='#26372e'
const face=(i)=>{
  const fur=['#ffa72f','#394b50','#fff9e7'][i], nose=i===1?'#ffb99a':ink
  const ears=i===2?'<path d="M21 36C7-5 29-3 33 28C42-5 63-2 45 37" fill="#fff9e7"/><path d="M24 25l-3-11M42 25l5-12" stroke="#ffaf9b" stroke-width="4"/>':
    '<path d="M11 34L10 10Q10 7 14 9L28 18H39L52 9Q56 7 56 12L54 36" fill="'+fur+'"/><path d="M16 22v-6l6 5M45 21l6-5v7" stroke="none" fill="#f78a75"/>'
  return ears+'<path d="M11 29Q6 35 7 43C8 64 56 64 58 43Q59 35 54 29" fill="'+fur+'"/><path d="M11 31Q15 18 33 18Q50 18 54 31" stroke="none" fill="'+fur+'"/>'+
    (i===0?'<path d="M25 20l2 6M33 19v8M41 20l-2 6" stroke="#de711f" stroke-width="3.6"/>':'')+
    (i===1?'<path d="M13 46Q31 43 33 29Q37 43 53 46C49 61 16 61 13 46" stroke="none" fill="#fff7df"/>':'')+
    '<g fill="'+(i===1?'#ffc950':ink)+'" stroke="none"><ellipse cx="21" cy="36" rx="2.5" ry="3.5"/><ellipse cx="44" cy="36" rx="2.5" ry="3.5"/></g><path d="M30 40h5l-2.5 2z" fill="'+nose+'"/><path d="M27 44q2 4 5.5-1 3 5 6 1" fill="none" stroke-width="1.7"/><path d="M15 43h4m27 0h4" stroke="#f38a77" stroke-width="3"/>'+
    (i===2?'':'<path d="M13 39 3 37M13 44 3 46M52 39l10-2M52 44l10 2" stroke-width="1.6"/>')
}
export const pet=i=>'<svg class="pet" viewBox="0 0 65 65" stroke="'+ink+'" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">'+face(i)+'</svg>'
export const hero=()=>`<svg class="hero" viewBox="0 0 330 175" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<g fill="#ffda73"><path d="M28 71q1 14 11 16-10 2-11 16-1-14-11-16 10-2 11-16M295 45q1 14 11 16-10 2-11 16-1-14-11-16 10-2 11-16M82 11q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10M275 127q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10"/><circle cx="32" cy="121" r="2.8"/><circle cx="249" cy="23" r="2.8"/></g>
<g stroke="#142f28" stroke-width="3.5" stroke-linejoin="round">
${[-1,1].map((v,i)=>`<g transform="translate(${v*54} 16) rotate(${v*20} 165 85)"><rect x="120" y="20" width="90" height="123" rx="10" fill="#fcf5dd"/><g fill="${i?'#d9493e':'#213c34'}" stroke="none" font-family="Georgia,serif" font-weight="bold"><text font-size="23" x="${i?185:126}" y="44">A</text><text x="165" y="105" font-size="64" text-anchor="middle">${i?'♥':'♠'}</text></g></g>`).join('')}
<g transform="rotate(-4 165 80)"><rect x="115" y="13" width="100" height="137" rx="11" fill="#fdf8e9"/><rect x="123" y="21" width="84" height="121" rx="6" fill="#ffcc54" stroke-width="1.8"/>
<path d="M128 138Q127 112 165 109Q202 112 202 138" fill="#ea6347"/><path d="M145 119l20 19 20-19" fill="white"/>
<g transform="translate(118 43) scale(1.43)" stroke-width="2.2" stroke-linecap="round">${face(0)}</g>
<path d="M145 60l-5-22 15 9 9-17 10 17 15-9-5 22z" fill="#ffdb69" stroke-width="2.8"/><path d="M164 43l5 7-5 6-5-6z" fill="#f4684f" stroke-width="1.8"/>
<path d="M165 127l-12-6v15l12-6 12 6v-15z" fill="#15735a" stroke-width="2"/></g></g></svg>`
