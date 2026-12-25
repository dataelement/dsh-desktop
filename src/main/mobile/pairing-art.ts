// Inline SVGs share the pairing window’s theme and reduced-motion styles.
export const pairingDevices = `<svg class="device" viewBox="0 0 176 108" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="metal" x1=".25" x2=".75" y2="1">
      <stop stop-color="#f8fafc"/><stop offset=".22" stop-color="#9fa4af"/><stop offset=".5" stop-color="#656974"/><stop offset=".73" stop-color="#d4d7e1"/><stop offset="1" stop-color="#838792"/>
    </linearGradient>
    <linearGradient id="base">
      <stop stop-color="#6e737e"/><stop offset=".045" stop-color="#eff1f5"/><stop offset=".12" stop-color="#afb3bd"/><stop offset=".45" stop-color="#d4d6dc"/><stop offset=".78" stop-color="#9a9fac"/><stop offset="1" stop-color="#e4e7ee"/>
    </linearGradient>
    <linearGradient id="pane" x1=".08" y1="0" x2=".84" y2="1">
      <stop class="pearl"/><stop class="mist" offset=".38"/><stop class="slate" offset=".72"/><stop class="ink" offset="1"/>
    </linearGradient>
    <linearGradient id="veil" x1=".1" y1=".1" x2=".86" y2=".78">
      <stop stop-color="#fafcff" stop-opacity=".06"/><stop offset=".38" stop-color="#d9e4ff" stop-opacity=".35"/><stop offset=".66" stop-color="#bacaf5" stop-opacity=".15"/><stop offset="1" stop-color="#a6bce3" stop-opacity=".02"/>
    </linearGradient>
    <linearGradient id="frost" x1=".24" x2=".56" y2="1">
      <stop stop-color="#f0f3ff" stop-opacity=".53"/><stop offset=".34" stop-color="#cfdbff" stop-opacity=".16"/><stop offset=".7" stop-color="#536385" stop-opacity=".1"/><stop offset="1" stop-color="#232639" stop-opacity=".45"/>
    </linearGradient>
    <linearGradient id="glint" x1="0" y1=".1" x2=".95" y2=".45">
      <stop stop-color="#fff" stop-opacity=".6"/><stop offset=".53" stop-color="#fbfdff" stop-opacity=".12"/><stop offset="1" stop-color="#f7faff" stop-opacity=".04"/>
    </linearGradient>
    <linearGradient id="sweep" x1="0" y1="0" x2=".9" y2=".18">
      <stop stop-color="#f4fcff" stop-opacity="0"/><stop offset=".75" stop-color="#c9ecff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="bloom"><stop stop-color="#f6feff" stop-opacity=".7"/><stop offset="1" stop-color="#afd7ff" stop-opacity="0"/></radialGradient>
    <radialGradient id="shade"><stop stop-color="#030816" stop-opacity=".48"/><stop offset="1" stop-color="#030816" stop-opacity="0"/></radialGradient>
    <clipPath id="panel"><rect x="13.5" y="10" width="123" height="76" rx="4"/></clipPath>
    <clipPath id="handset"><rect x="116" y="26" width="40" height="73" rx="8.5"/></clipPath>
  </defs>
  <ellipse cx="75" cy="93.5" rx="75" ry="6" fill="url(#shade)"/>
  <rect x="10" y="6.5" width="130" height="84" rx="7.5" fill="#16171b" stroke="url(#metal)" stroke-width="1.45"/>
  <g clip-path="url(#panel)">
    <path d="M13 9h124v78H13z" fill="url(#pane)"/>
    <path class="waterBack" d="M8 22C49 112 102 14 151 36L147 97H4Z" fill="url(#veil)" stroke="url(#glint)" stroke-width=".8"/>
    <path class="waterFront" d="M6 77C56 100 103 37 150 49L143 101H4Z" fill="url(#frost)" stroke="url(#glint)" stroke-width="1"/>
    <path d="M12 8h125C90 10 78 40 12 40Z" fill="url(#glint)" opacity=".34"/>
    <path class="trace" d="M-42 4H8l-18 86h-50Z" fill="url(#sweep)"/>
    <path d="M64 9h22v3q0 2-2 2H66q-2 0-2-2Z" fill="#16171b"/>
    <path transform="translate(55 28) scale(.04)" fill="#f9faff" fill-opacity=".97" d="M478.318 218C605.318 218 683.318 287 687.318 404L691.318 472C693.318 525 697.319 556 726.318 574C746.318 587 774.318 585 790.318 562C799.318 550 802.318 539 792.318 534C747.319 513 727.318 472 738.318 428C739.652 420 742.652 418.667 747.318 424C774.318 450 815.318 460 831.318 501C855.318 457 898.318 456 930.318 436C936.318 431.333 939.318 433.333 939.318 442C938.318 496 903.318 535 850.318 547C841.318 570 833.318 592 819.318 622C773.318 723 661.318 782 491.318 782H294.318C161.319 782 74.3183 714 53.3184 592C41.3184 526 38.3184 433 50.3184 375C70.3184 277 113.82 218 234.32 218H478.318ZM571.82 350.5C469.82 333.5 277.82 329.5 164.82 350.5C138.82 355.5 114.318 379 110.318 404C100.318 451 102.318 551 124.318 596C155.318 660 214.319 697 315.318 705C324.318 678 346.319 662 376.318 662C404.318 662 427.318 678 435.318 705C493.318 699 526.318 680 562.318 652C621.318 606 633.749 527.103 633.749 424C633.749 385.144 604.82 355.5 571.82 350.5ZM179.32 264C167.722 264 158.32 273.402 158.32 285C158.32 296.598 167.722 306 179.32 306C190.918 306 200.32 296.598 200.32 285C200.32 273.402 190.918 264 179.32 264ZM245.551 264C233.953 264 224.551 273.402 224.551 285C224.551 296.598 233.953 306 245.551 306C257.149 306 266.551 296.598 266.551 285C266.551 273.402 257.149 264 245.551 264ZM311.782 264C300.184 264 290.782 273.402 290.782 285C290.782 296.598 300.184 306 311.782 306C323.38 306 332.782 296.598 332.782 285C332.782 273.402 323.38 264 311.782 264Z"/>
    <path d="M151 12a46 83 0 1 0 0 160Z" fill="url(#shade)" opacity=".7"/>
  </g>
  <path d="M.8 88.4h148.4v1.9c-.6 2.4-5 3.9-11 3.9H12c-6 0-10.6-1.5-11.2-3.9Z" fill="url(#base)"/>
  <path d="M1 89h148" stroke="#f8faff" stroke-opacity=".7"/>
  <path d="M2 91Q4 94 13 94H136Q145 94 148 91Z" fill="#0f1422" opacity=".29"/>
  <path d="M60 88.4h30q-.9 2.5-4 2.5H64q-3 0-4-2.5" fill="#7b808c"/>
  <ellipse cx="136" cy="102" rx="36" ry="5" fill="url(#shade)"/>
  <path stroke="#8c909a" stroke-linecap="round" d="M112 41v7m0 3v7m48-14v9"/>
  <rect x="113" y="23" width="46" height="79" rx="11.5" stroke="url(#metal)" stroke-width="1.6" fill="#121419"/>
  <g clip-path="url(#handset)">
    <path d="M116 26h40v73h-40z" fill="url(#pane)"/>
    <path class="waterPhone" d="M113 77C143 58 125 32 159 28v82h-46Z" fill="url(#veil)" stroke="url(#glint)" stroke-width=".8"/>
    <path class="waterPhone" d="M112 94C154 68 127 55 160 46v60h-48Z" fill="url(#frost)" stroke="url(#glint)" stroke-width=".8"/>
    <path d="M114 24h43C124 37 147 48 114 58Z" fill="url(#glint)" opacity=".48"/>
    <ellipse class="phoneBloom" cx="136" cy="62" rx="27" ry="39" fill="url(#bloom)"/>
    <circle class="checkCircle" cx="136" cy="62" r="12.5" stroke="#f9fcff" stroke-width=".95"/>
    <rect x="129" y="28.5" width="14" height="3.5" rx="1.75" fill="#13151a"/>
    <path class="toPhone" d="M129 62h14m-6-6 6 6-6 6" stroke="#fcfdff" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2"/>
    <path class="onPhone" pathLength="1" d="m129 62 5 5 10-11" stroke="#fcfdff" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4"/>
    <path d="M129 96.4h14" stroke="#fbfcff" stroke-width="1.4" stroke-linecap="round" opacity=".8"/>
  </g>
  <g stroke="var(--blue)" stroke-width="1.5" stroke-linecap="round">
    <path class="beacon" d="M164 56q5 6 0 12"/><path class="beacon b2" d="M168 52q8 10 0 20"/>
  </g>
</svg>`

export const pairingWaves = `<svg class="wake" aria-hidden="true" viewBox="0 0 620 162" fill="none" xmlns="http://www.w3.org/2000/svg">
 <defs>
  <linearGradient id="rippleFade"><stop stop-color="currentColor" stop-opacity="0"/><stop offset=".18" stop-color="currentColor" stop-opacity=".72"/><stop offset=".35" stop-color="currentColor"/><stop offset=".65" stop-color="currentColor"/><stop offset=".82" stop-color="currentColor" stop-opacity=".72"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient>
 </defs>
<g class="current">
  <path d="M0 75 C70 100 86 8 162 64 S239 164 310 76 S417 9 475 92 S557 63 620 73" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.08"/>
  <path d="M0 77 C70 96 86 17 162 68 S239 153 310 76 S417 20 475 90 S557 69 620 74" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.11"/>
  <path d="M0 79 C70 92 86 26 162 72 S239 142 310 76 S417 31 475 88 S557 75 620 75" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.14"/>
  <path d="M0 81 C70 88 86 35 162 76 S239 131 310 76 S417 42 475 86 S557 81 620 76" stroke="url(#rippleFade)" stroke-width="1.05" opacity="0.29"/>
  <path class="sparkline" pathLength="100" stroke-width="1.15" stroke="url(#rippleFade)" d="M0 81 C70 88 86 35 162 76 S239 131 310 76 S417 42 475 86 S557 81 620 76"/>
  <path d="M0 83 C70 84 86 44 162 80 S239 120 310 76 S417 53 475 84 S557 87 620 77" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.14"/>
  <path d="M0 85 C70 80 86 53 162 84 S239 109 310 76 S417 64 475 82 S557 93 620 78" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.11"/>
  <path d="M0 87 C70 76 86 62 162 88 S239 98 310 76 S417 75 475 80 S557 99 620 79" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.08"/>
</g><g class="current other"><path d="M0 93 C55 92 98 101 158 95 S249 16 310 80 S402 120 474 68 S556 67 620 76" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.08"/>
  <path d="M0 92 C55 95 98 108 158 93 S249 24 310 80 S402 126 474 72 S556 62 620 78" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.11"/>
  <path d="M0 91 C55 98 98 115 158 91 S249 32 310 80 S402 132 474 76 S556 57 620 80" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.14"/>
  <path d="M0 90 C55 101 98 122 158 89 S249 40 310 80 S402 138 474 80 S556 52 620 82" stroke="url(#rippleFade)" stroke-width="1.05" opacity="0.29"/>
  <path class="sparkline far" pathLength="100" stroke-width="1.15" stroke="url(#rippleFade)" d="M0 90 C55 101 98 122 158 89 S249 40 310 80 S402 138 474 80 S556 52 620 82"/>
  <path d="M0 89 C55 104 98 129 158 87 S249 48 310 80 S402 144 474 84 S556 47 620 84" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.14"/>
  <path d="M0 88 C55 107 98 136 158 85 S249 56 310 80 S402 150 474 88 S556 42 620 86" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.11"/>
  <path d="M0 87 C55 110 98 143 158 83 S249 64 310 80 S402 156 474 92 S556 37 620 88" stroke="url(#rippleFade)" stroke-width="0.78" opacity="0.08"/>
</g></svg>`
