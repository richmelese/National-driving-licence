'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon } from './Icons';

/** ISO 3166-1 alpha-2 code : English short name. Ethiopia is left out (foreign licences only). */
const RAW =
  'AF:Afghanistan|AL:Albania|DZ:Algeria|AD:Andorra|AO:Angola|AG:Antigua and Barbuda|AR:Argentina|AM:Armenia|AU:Australia|AT:Austria|AZ:Azerbaijan|BS:Bahamas|BH:Bahrain|BD:Bangladesh|BB:Barbados|BY:Belarus|BE:Belgium|BZ:Belize|BJ:Benin|BT:Bhutan|BO:Bolivia|BA:Bosnia and Herzegovina|BW:Botswana|BR:Brazil|BN:Brunei|BG:Bulgaria|BF:Burkina Faso|BI:Burundi|CV:Cabo Verde|KH:Cambodia|CM:Cameroon|CA:Canada|CF:Central African Republic|TD:Chad|CL:Chile|CN:China|CO:Colombia|KM:Comoros|CG:Congo|CD:Congo (Democratic Republic)|CR:Costa Rica|CI:Côte d’Ivoire|HR:Croatia|CU:Cuba|CY:Cyprus|CZ:Czechia|DK:Denmark|DJ:Djibouti|DM:Dominica|DO:Dominican Republic|EC:Ecuador|EG:Egypt|SV:El Salvador|GQ:Equatorial Guinea|ER:Eritrea|EE:Estonia|SZ:Eswatini|FJ:Fiji|FI:Finland|FR:France|GA:Gabon|GM:Gambia|GE:Georgia|DE:Germany|GH:Ghana|GR:Greece|GD:Grenada|GT:Guatemala|GN:Guinea|GW:Guinea-Bissau|GY:Guyana|HT:Haiti|HN:Honduras|HU:Hungary|IS:Iceland|IN:India|ID:Indonesia|IR:Iran|IQ:Iraq|IE:Ireland|IL:Israel|IT:Italy|JM:Jamaica|JP:Japan|JO:Jordan|KZ:Kazakhstan|KE:Kenya|KI:Kiribati|KW:Kuwait|KG:Kyrgyzstan|LA:Laos|LV:Latvia|LB:Lebanon|LS:Lesotho|LR:Liberia|LY:Libya|LI:Liechtenstein|LT:Lithuania|LU:Luxembourg|MG:Madagascar|MW:Malawi|MY:Malaysia|MV:Maldives|ML:Mali|MT:Malta|MH:Marshall Islands|MR:Mauritania|MU:Mauritius|MX:Mexico|FM:Micronesia|MD:Moldova|MC:Monaco|MN:Mongolia|ME:Montenegro|MA:Morocco|MZ:Mozambique|MM:Myanmar|NA:Namibia|NR:Nauru|NP:Nepal|NL:Netherlands|NZ:New Zealand|NI:Nicaragua|NE:Niger|NG:Nigeria|KP:North Korea|MK:North Macedonia|NO:Norway|OM:Oman|PK:Pakistan|PW:Palau|PS:Palestine|PA:Panama|PG:Papua New Guinea|PY:Paraguay|PE:Peru|PH:Philippines|PL:Poland|PT:Portugal|QA:Qatar|RO:Romania|RU:Russia|RW:Rwanda|KN:Saint Kitts and Nevis|LC:Saint Lucia|VC:Saint Vincent and the Grenadines|WS:Samoa|SM:San Marino|ST:São Tomé and Príncipe|SA:Saudi Arabia|SN:Senegal|RS:Serbia|SC:Seychelles|SL:Sierra Leone|SG:Singapore|SK:Slovakia|SI:Slovenia|SB:Solomon Islands|SO:Somalia|ZA:South Africa|KR:South Korea|SS:South Sudan|ES:Spain|LK:Sri Lanka|SD:Sudan|SR:Suriname|SE:Sweden|CH:Switzerland|SY:Syria|TW:Taiwan|TJ:Tajikistan|TZ:Tanzania|TH:Thailand|TL:Timor-Leste|TG:Togo|TO:Tonga|TT:Trinidad and Tobago|TN:Tunisia|TR:Türkiye|TM:Turkmenistan|TV:Tuvalu|UG:Uganda|UA:Ukraine|AE:United Arab Emirates|GB:United Kingdom|US:United States|UY:Uruguay|UZ:Uzbekistan|VU:Vanuatu|VA:Vatican City|VE:Venezuela|VN:Vietnam|YE:Yemen|ZM:Zambia|ZW:Zimbabwe';

/** Other names people type, so "USA" or "UK" still finds the country. */
const ALIASES: Record<string, string> = {
  US: 'usa united states of america america',
  GB: 'uk great britain england scotland wales britain',
  AE: 'uae emirates dubai',
  CD: 'drc congo-kinshasa zaire',
  CG: 'congo-brazzaville',
  KR: 'korea republic',
  KP: 'dprk',
  CI: "ivory coast cote d'ivoire",
  TR: 'turkey',
  CZ: 'czech republic',
  SZ: 'swaziland',
  MK: 'macedonia',
  NL: 'holland',
  DE: 'deutschland',
  RU: 'russian federation',
};

/** Countries offered first: Ethiopia's neighbours and the most frequent issuers. */
const FIRST = ['KE', 'DJ', 'SD', 'SS', 'SO', 'ER', 'US', 'GB', 'AE', 'SA', 'CN', 'IN'];

export type Country = { code: string; name: string };
export const COUNTRIES: Country[] = RAW.split('|').map((p) => {
  const [code, name] = p.split(':');
  return { code, name };
});

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Finds the list entry for a stored value ("Kenya", "USA", "united kingdom"…). */
export function findCountry(value: string | undefined | null): Country | undefined {
  if (!value) return undefined;
  const v = norm(value);
  return COUNTRIES.find((c) => norm(c.name) === v || c.code.toLowerCase() === v || (ALIASES[c.code] ?? '').split(' ').includes(v));
}

/**
 * Searchable country dropdown. Submits the English country name under `name` (works with formData).
 * Typing filters by name, ISO code or a common alias (USA, UK, UAE, DRC…).
 */
export function CountrySelect({
  name,
  required,
  defaultValue,
  placeholder = 'Choose a country…',
  onChange,
}: {
  name: string;
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  onChange?: (c: Country | null) => void;
}) {
  const [selected, setSelected] = useState<Country | null>(() => findCountry(defaultValue) ?? null);
  const [text, setText] = useState(() => selected?.name ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const options = useMemo(() => {
    const q = norm(text);
    const showAll = !q || (selected && q === norm(selected.name));
    const match = (c: Country) => showAll || norm(c.name).includes(q) || c.code.toLowerCase() === q || (ALIASES[c.code] ?? '').includes(q);
    const all = COUNTRIES.filter(match);
    if (!showAll) {
      // Names starting with the query first.
      return all.sort((a, b) => Number(!norm(a.name).startsWith(q)) - Number(!norm(b.name).startsWith(q)));
    }
    const first = FIRST.map((c) => COUNTRIES.find((x) => x.code === c)!).filter(Boolean);
    return [...first, ...all.filter((c) => !FIRST.includes(c.code))];
  }, [text, selected]);
  const splitAt = !norm(text) || (selected && norm(text) === norm(selected.name)) ? FIRST.length : -1;

  // The visible input carries the validation message, so the browser shows it on submit.
  useEffect(() => {
    inputRef.current?.setCustomValidity(text && !selected ? 'Choose a country from the list.' : '');
  }, [text, selected]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) {
        setOpen(false);
        // Leaving with a typed name that matches exactly: take it.
        if (!selected) {
          const exact = findCountry(text);
          if (exact) choose(exact, false);
        }
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  });

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function choose(c: Country, close = true) {
    setSelected(c);
    setText(c.name);
    onChange?.(c);
    if (close) setOpen(false);
  }

  return (
    <div className={`country-select${open ? ' open' : ''}`} ref={boxRef}>
      <input type="hidden" name={name} value={selected?.name ?? ''} />
      <span className="country-flag" aria-hidden>
        {selected ? <span className={`fi fi-${selected.code.toLowerCase()} country-flag-img`} /> : <Icon name="globe" size={18} />}
      </span>
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        required={required}
        value={text}
        placeholder={placeholder}
        onFocus={(e) => {
          setOpen(true);
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          if (selected) {
            setSelected(null);
            onChange?.(null);
          }
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === 'Enter' && open && options[active]) { e.preventDefault(); choose(options[active]); }
          else if (e.key === 'Escape') { setOpen(false); }
          else if (e.key === 'Tab' && open && !selected && options[0] && text) { choose(options[active] ?? options[0]); }
        }}
      />
      <button type="button" className="country-caret" tabIndex={-1} aria-label="Show countries" onMouseDown={(e) => { e.preventDefault(); setOpen((o) => !o); inputRef.current?.focus(); }}>
        <Icon name="chevron" size={16} />
      </button>
      {open && (
        <ul className="country-list" role="listbox" id={listId} ref={listRef}>
          {options.length === 0 && <li className="country-none">No country matches “{text}”.</li>}
          {options.map((c, i) => (
            <li
              key={c.code}
              data-i={i}
              role="option"
              aria-selected={selected?.code === c.code}
              className={`${i === active ? 'active' : ''}${selected?.code === c.code ? ' chosen' : ''}${i === splitAt ? ' split' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(c);
              }}
            >
              {i === 0 && splitAt > 0 && <span className="country-group">Neighbours and frequent</span>}
              {i === splitAt && <span className="country-group">All countries</span>}
              <span className="country-row">
                <span className={`fi fi-${c.code.toLowerCase()} country-flag-img`} aria-hidden />
                <span className="country-row-name">{c.name}</span>
                <span className="country-code">{c.code}</span>
                {selected?.code === c.code && <Icon name="check" size={16} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
