/* NETFORGE — completion layer for the Hungarian / German / Spanish dictionaries.
   Loaded last (after adv-i18n.js). Adds the strings the advanced layer, the
   platform pages and the documentation page render, localises the date and
   relative-time formatters, and translates countable/dynamic strings that a
   static dictionary cannot cover. */
(function () {
  'use strict';
  if (typeof nfHu === 'undefined' || typeof nfDe === 'undefined' || typeof nfEs === 'undefined') return;

  /* ------------------------------------------------------------- locale */

  const LOCALES = { hu: 'hu-HU', de: 'de-DE', es: 'es-ES' };
  const lang = () => (typeof window.nfLang === 'function' ? window.nfLang() : (localStorage.getItem('nf-language') || 'en'));
  window.nfLocale = function () { return LOCALES[lang()] || undefined; };

  /* --------------------------------------------------------- dictionary */

  const ROWS = [
    /* ---------------------------------------------------------- chrome */
    ["ADVANCED DNS TOOLS / TOOL", "FEJLETT DNS-ESZKÖZÖK / ESZKÖZ", "ERWEITERTE DNS-WERKZEUGE / WERKZEUG", "HERRAMIENTAS DNS AVANZADAS / HERRAMIENTA"],
    ["ADVANCED DEVELOPER UTILITIES / TOOL", "FEJLETT FEJLESZTŐI ESZKÖZÖK / ESZKÖZ", "ERWEITERTE ENTWICKLER-WERKZEUGE / WERKZEUG", "UTILIDADES AVANZADAS DE DESARROLLO / HERRAMIENTA"],
    ["ADVANCED IP & ROUTING / TOOL", "FEJLETT IP- ÉS ÚTVONALAZÁS / ESZKÖZ", "ERWEITERTE IP- & ROUTING-TOOLS / WERKZEUG", "IP Y ENRUTAMIENTO AVANZADOS / HERRAMIENTA"],
    ["ADVANCED WEBSITE ANALYZER / TOOL", "FEJLETT WEBOLDAL-ELEMZŐ / ESZKÖZ", "ERWEITERTER WEBSITE-ANALYSATOR / WERKZEUG", "ANALIZADOR WEB AVANZADO / HERRAMIENTA"],
    ["NETWORK MONITORING / TOOL", "HÁLÓZATI MONITOROZÁS / ESZKÖZ", "NETZWERKÜBERWACHUNG / WERKZEUG", "MONITORIZACIÓN DE RED / HERRAMIENTA"],
    ["SSL & CERTIFICATE INTELLIGENCE / TOOL", "SSL- ÉS TANÚSÍTVÁNY-ELEMZÉS / ESZKÖZ", "SSL- & ZERTIFIKATS-INTELLIGENZ / WERKZEUG", "SSL E INTELIGENCIA DE CERTIFICADOS / HERRAMIENTA"],
    ["COMMAND CENTER", "PARANCSKÖZPONT", "KOMMANDOZENTRALE", "CENTRO DE COMANDOS"],
    ["NETWORK WORKBENCH", "HÁLÓZATI MUNKAPAD", "NETZWERK-WERKBANK", "BANCO DE TRABAJO DE RED"],
    ["NETFORGE / ABOUT", "NETFORGE / RÓLUNK", "NETFORGE / ÜBER UNS", "NETFORGE / ACERCA DE"],
    ["NETFORGE / ACTIVITY", "NETFORGE / AKTIVITÁS", "NETFORGE / AKTIVITÄT", "NETFORGE / ACTIVIDAD"],
    ["NETFORGE / DIFF", "NETFORGE / ÖSSZEHASONLÍTÁS", "NETFORGE / VERGLEICH", "NETFORGE / COMPARACIÓN"],
    ["NETFORGE / INFORMATION", "NETFORGE / INFORMÁCIÓK", "NETFORGE / INFORMATIONEN", "NETFORGE / INFORMACIÓN"],
    ["NETFORGE / MANUAL", "NETFORGE / KÉZIKÖNYV", "NETFORGE / HANDBUCH", "NETFORGE / MANUAL"],
    ["NETFORGE / MONITORING", "NETFORGE / MONITOROZÁS", "NETFORGE / ÜBERWACHUNG", "NETFORGE / MONITORIZACIÓN"],
    ["NETFORGE / OPERATIONS", "NETFORGE / MŰVELETEK", "NETFORGE / BETRIEB", "NETFORGE / OPERACIONES"],
    ["NETFORGE / PINNED", "NETFORGE / KITŰZVE", "NETFORGE / ANGEHEFTET", "NETFORGE / FIJADOS"],
    ["NETFORGE / PRIVACY", "NETFORGE / ADATVÉDELEM", "NETFORGE / DATENSCHUTZ", "NETFORGE / PRIVACIDAD"],
    ["LIVE MEASUREMENTS", "ÉLŐ MÉRÉSEK", "LIVE-MESSUNGEN", "MEDICIONES EN VIVO"],
    ["LOCAL · THIS BROWSER", "HELYI · EZ A BÖNGÉSZŐ", "LOKAL · DIESER BROWSER", "LOCAL · ESTE NAVEGADOR"],
    ["SERVER-SIDE SCHEDULER", "SZERVEROLDALI ÜTEMEZŐ", "SERVERSEITIGER SCHEDULER", "PROGRAMADOR DEL SERVIDOR"],
    ["HEALTH REPORT PDF", "ÁLLAPOTJELENTÉS PDF", "ZUSTANDSBERICHT PDF", "INFORME DE ESTADO PDF"],
    ["EXPORT CSV", "CSV-EXPORT", "CSV EXPORTIEREN", "EXPORTAR CSV"],
    ["ADD MONITOR", "FIGYELŐ HOZZÁADÁSA", "MONITOR HINZUFÜGEN", "AÑADIR MONITOR"],
    ["Add monitor", "Figyelő hozzáadása", "Monitor hinzufügen", "Añadir monitor"],
    ["OPEN TOOL", "ESZKÖZ MEGNYITÁSA", "WERKZEUG ÖFFNEN", "ABRIR HERRAMIENTA"],
    ["REMOVE ALL", "ÖSSZES TÖRLÉSE", "ALLE ENTFERNEN", "ELIMINAR TODO"],
    ["RUN NOW", "FUTTATÁS MOST", "JETZT AUSFÜHREN", "EJECUTAR AHORA"],
    ["Search tools", "Eszközök keresése", "Werkzeuge suchen", "Buscar herramientas"],
    ["Recent checks", "Legutóbbi ellenőrzések", "Letzte Prüfungen", "Comprobaciones recientes"],
    ["API documentation", "API-dokumentáció", "API-Dokumentation", "Documentación de la API"],
    ["Local preview:", "Helyi előnézet:", "Lokale Vorschau:", "Vista previa local:"],
    ["Production API", "Éles API", "Produktions-API", "API de producción"],
    ["Local tool history", "Helyi eszköz-előzmények", "Lokaler Werkzeugverlauf", "Historial local de herramientas"],
    ["full history", "teljes előzmény", "vollständiger Verlauf", "historial completo"],
    ["open monitoring", "monitorozás megnyitása", "Überwachung öffnen", "abrir monitorización"],
    ["Global probe measurements", "Globális mérési pontok", "Globale Messpunkt-Messungen", "Mediciones de sondas globales"],
    ["Measuring…", "Mérés…", "Messung läuft…", "Midiendo…"],
    ["Reading scheduler status…", "Ütemező állapotának olvasása…", "Scheduler-Status wird gelesen…", "Leyendo estado del programador…"],
    ["Run all due now", "Minden esedékes futtatása most", "Alle fälligen jetzt ausführen", "Ejecutar ahora todos los pendientes"],

    /* --------------------------------------------------------- buttons */
    ["Analyze CSP →", "CSP elemzése →", "CSP analysieren →", "Analizar CSP →"],
    ["Analyze caching →", "Gyorsítótár elemzése →", "Caching analysieren →", "Analizar caché →"],
    ["Analyze cookies →", "Sütik elemzése →", "Cookies analysieren →", "Analizar cookies →"],
    ["Analyze images →", "Képek elemzése →", "Bilder analysieren →", "Analizar imágenes →"],
    ["Analyze response →", "Válasz elemzése →", "Antwort analysieren →", "Analizar respuesta →"],
    ["Analyze robots.txt →", "robots.txt elemzése →", "robots.txt analysieren →", "Analizar robots.txt →"],
    ["Analyze sitemap →", "Sitemap elemzése →", "Sitemap analysieren →", "Analizar sitemap →"],
    ["Build URL →", "URL összeállítása →", "URL erstellen →", "Construir URL →"],
    ["Calculate MTU →", "MTU kiszámítása →", "MTU berechnen →", "Calcular MTU →"],
    ["Check HSTS →", "HSTS ellenőrzése →", "HSTS prüfen →", "Comprobar HSTS →"],
    ["Check HTML →", "HTML ellenőrzése →", "HTML prüfen →", "Comprobar HTML →"],
    ["Check HTTP/3 →", "HTTP/3 ellenőrzése →", "HTTP/3 prüfen →", "Comprobar HTTP/3 →"],
    ["Check OCSP →", "OCSP ellenőrzése →", "OCSP prüfen →", "Comprobar OCSP →"],
    ["Check expiry →", "Lejárat ellenőrzése →", "Ablauf prüfen →", "Comprobar caducidad →"],
    ["Check favicons →", "Faviconok ellenőrzése →", "Favicons prüfen →", "Comprobar favicons →"],
    ["Check for changes →", "Változások keresése →", "Auf Änderungen prüfen →", "Buscar cambios →"],
    ["Check overlap →", "Átfedés ellenőrzése →", "Überlappung prüfen →", "Comprobar solapamiento →"],
    ["Check preload status →", "Preload-státusz ellenőrzése →", "Preload-Status prüfen →", "Comprobar estado de precarga →"],
    ["Check reputation →", "Hírnév ellenőrzése →", "Reputation prüfen →", "Comprobar reputación →"],
    ["Check type", "Típus ellenőrzése", "Typ prüfen", "Comprobar tipo"],
    ["Compare caches →", "Gyorsítótárak összehasonlítása →", "Caches vergleichen →", "Comparar cachés →"],
    ["Compare providers →", "Szolgáltatók összehasonlítása →", "Anbieter vergleichen →", "Comparar proveedores →"],
    ["Compare records →", "Rekordok összehasonlítása →", "Einträge vergleichen →", "Comparar registros →"],
    ["Compare text →", "Szövegek összehasonlítása →", "Texte vergleichen →", "Comparar texto →"],
    ["Compute checksums →", "Ellenőrzőösszegek számítása →", "Prüfsummen berechnen →", "Calcular sumas de verificación →"],
    ["Convert to CIDR →", "Átalakítás CIDR-re →", "In CIDR umwandeln →", "Convertir a CIDR →"],
    ["Convert to YAML →", "Átalakítás YAML-re →", "In YAML umwandeln →", "Convertir a YAML →"],
    ["Convert →", "Átalakítás →", "Umwandeln →", "Convertir →"],
    ["Decode certificate →", "Tanúsítvány dekódolása →", "Zertifikat dekodieren →", "Decodificar certificado →"],
    ["Detect type →", "Típus felismerése →", "Typ erkennen →", "Detectar tipo →"],
    ["Explore ASN →", "ASN felfedezése →", "ASN erkunden →", "Explorar ASN →"],
    ["Format XML →", "XML formázása →", "XML formatieren →", "Formatear XML →"],
    ["Generate UUIDs →", "UUID-k generálása →", "UUIDs erzeugen →", "Generar UUID →"],
    ["Generate fingerprints →", "Ujjlenyomatok generálása →", "Fingerprints erzeugen →", "Generar huellas →"],
    ["Generate report →", "Jelentés készítése →", "Bericht erstellen →", "Generar informe →"],
    ["Identify CA →", "CA azonosítása →", "CA identifizieren →", "Identificar CA →"],
    ["Inspect chain →", "Lánc vizsgálata →", "Kette prüfen →", "Inspeccionar cadena →"],
    ["Inspect cipher →", "Titkosítás vizsgálata →", "Verschlüsselung prüfen →", "Inspeccionar cifrado →"],
    ["Look up organization →", "Szervezet keresése →", "Organisation nachschlagen →", "Buscar organización →"],
    ["Look up prefix →", "Prefix keresése →", "Präfix nachschlagen →", "Buscar prefijo →"],
    ["Measure TTFB →", "TTFB mérése →", "TTFB messen →", "Medir TTFB →"],
    ["Measure latency →", "Késleltetés mérése →", "Latenz messen →", "Medir latencia →"],
    ["Measure loss →", "Veszteség mérése →", "Verlust messen →", "Medir pérdida →"],
    ["Measure resources →", "Erőforrások mérése →", "Ressourcen messen →", "Medir recursos →"],
    ["Parse cron →", "Cron értelmezése →", "Cron parsen →", "Analizar cron →"],
    ["Probe versions →", "Verziók vizsgálata →", "Versionen prüfen →", "Probar versiones →"],
    ["Query CAA →", "CAA lekérdezése →", "CAA abfragen →", "Consultar CAA →"],
    ["Query SOA →", "SOA lekérdezése →", "SOA abfragen →", "Consultar SOA →"],
    ["Query SRV →", "SRV lekérdezése →", "SRV abfragen →", "Consultar SRV →"],
    ["Read preview tags →", "Előnézeti tagek olvasása →", "Vorschau-Tags lesen →", "Leer etiquetas de vista previa →"],
    ["Read scheduler status →", "Ütemező állapotának olvasása →", "Scheduler-Status lesen →", "Leer estado del programador →"],
    ["Refresh all widgets →", "Összes widget frissítése →", "Alle Widgets aktualisieren →", "Actualizar todos los widgets →"],
    ["Render Markdown →", "Markdown megjelenítése →", "Markdown rendern →", "Renderizar Markdown →"],
    ["Run regex →", "Regex futtatása →", "Regex ausführen →", "Ejecutar regex →"],
    ["Scan for mixed content →", "Vegyes tartalom keresése →", "Nach gemischtem Inhalt suchen →", "Buscar contenido mixto →"],
    ["Search CT logs →", "Keresés a CT-naplókban →", "CT-Logs durchsuchen →", "Buscar en registros CT →"],
    ["Start DNS monitor →", "DNS-figyelő indítása →", "DNS-Monitor starten →", "Iniciar monitor DNS →"],
    ["Start certificate monitor →", "Tanúsítványfigyelő indítása →", "Zertifikatsmonitor starten →", "Iniciar monitor de certificados →"],
    ["Start monitoring →", "Monitorozás indítása →", "Überwachung starten →", "Iniciar monitorización →"],
    ["Test CORS →", "CORS tesztelése →", "CORS testen →", "Probar CORS →"],
    ["Test HTTP/2 →", "HTTP/2 tesztelése →", "HTTP/2 testen →", "Probar HTTP/2 →"],
    ["Test compression →", "Tömörítés tesztelése →", "Komprimierung testen →", "Probar compresión →"],
    ["Trace redirects →", "Átirányítások követése →", "Weiterleitungen verfolgen →", "Rastrear redirecciones →"],
    ["Validate DNSSEC →", "DNSSEC ellenőrzése →", "DNSSEC validieren →", "Validar DNSSEC →"],
    ["Validate UUID →", "UUID ellenőrzése →", "UUID validieren →", "Validar UUID →"],
    ["Validate YAML →", "YAML ellenőrzése →", "YAML validieren →", "Validar YAML →"],
    ["Validate origin →", "Origin ellenőrzése →", "Origin validieren →", "Validar origen →"],
    ["Walk the chain →", "Lánc bejárása →", "Kette durchlaufen →", "Recorrer la cadena →"],
    /* --------------------------------------------------- field labels */
    ["Availability & TTFB", "Elérhetőség és TTFB", "Verfügbarkeit & TTFB", "Disponibilidad y TTFB"],
    ["Base MTU", "Alap MTU", "Basis-MTU", "MTU base"],
    ["Connection & public IP", "Kapcsolat és nyilvános IP", "Verbindung & öffentliche IP", "Conexión e IP pública"],
    ["DNS health", "DNS-állapot", "DNS-Zustand", "Estado DNS"],
    ["DNS answer present", "Érkezett DNS-válasz", "DNS-Antwort vorhanden", "Respuesta DNS presente"],
    ["Cron expression", "Cron-kifejezés", "Cron-Ausdruck", "Expresión cron"],
    ["Target domain", "Cél-domain", "Ziel-Domain", "Dominio objetivo"],
    ["Second resolver for comparison", "Második feloldó az összehasonlításhoz", "Zweiter Resolver zum Vergleich", "Segundo resolutor para comparar"],
    ["Third resolver (unfiltered)", "Harmadik feloldó (szűretlen)", "Dritter Resolver (ungefiltert)", "Tercer resolutor (sin filtrar)"],
    ["Public IP address", "Nyilvános IP-cím", "Öffentliche IP-Adresse", "Dirección IP pública"],
    ["Report label (optional)", "Jelentés címkéje (opcionális)", "Berichtslabel (optional)", "Etiqueta del informe (opcional)"],
    ["Sitemap URL (optional)", "Sitemap URL (opcionális)", "Sitemap-URL (optional)", "URL del sitemap (opcional)"],
    ["PEM certificate (optional)", "PEM-tanúsítvány (opcionális)", "PEM-Zertifikat (optional)", "Certificado PEM (opcional)"],
    ["PEM or base64 certificate", "PEM- vagy base64-tanúsítvány", "PEM- oder Base64-Zertifikat", "Certificado PEM o base64"],
    ["Parameters (one key=value per line)", "Paraméterek (soronként egy kulcs=érték)", "Parameter (eine key=value pro Zeile)", "Parámetros (un clave=valor por línea)"],
    ["Paths to test (comma separated)", "Tesztelendő útvonalak (vesszővel elválasztva)", "Zu testende Pfade (kommagetrennt)", "Rutas a probar (separadas por comas)"],
    ["Test origin", "Teszt origin", "Test-Origin", "Origen de prueba"],
    ["Inner traffic is IPv6", "A belső forgalom IPv6", "Innerer Verkehr ist IPv6", "El tráfico interno es IPv6"],
    ["Longest matching rule wins.", "A leghosszabb egyező szabály nyer.", "Die längste passende Regel gewinnt.", "Gana la regla coincidente más larga."],
    ["Works per label; the full domain is converted label by label.", "Címkénként működik; a teljes domain címkéről címkére alakul.", "Arbeitet pro Label; die Domain wird Label für Label umgewandelt.", "Funciona por etiqueta; el dominio se convierte etiqueta por etiqueta."],
    ["Use the origin of the site that will call the API.", "Használd annak az oldalnak az originjét, amelyik az API-t hívja.", "Verwende den Origin der Website, die die API aufruft.", "Usa el origen del sitio que llamará a la API."],
    ["Used only when no PEM is pasted below.", "Csak akkor használatos, ha lent nem illesztesz be PEM-et.", "Wird nur verwendet, wenn unten kein PEM eingefügt ist.", "Solo se usa si no pegas un PEM abajo."],
    ["No scheme or path. Port 443 is used.", "Nincs séma vagy útvonal. A 443-as portot használja.", "Kein Schema oder Pfad. Port 443 wird verwendet.", "Sin esquema ni ruta. Se usa el puerto 443."],
    ["IPv4 address, integer or hex", "IPv4-cím, egész szám vagy hex", "IPv4-Adresse, Ganzzahl oder Hex", "Dirección IPv4, entero o hex"],
    ["Accepts 192.168.1.1, 3232235777 or 0xC0A80101", "Elfogad: 192.168.1.1, 3232235777 vagy 0xC0A80101", "Akzeptiert 192.168.1.1, 3232235777 oder 0xC0A80101", "Acepta 192.168.1.1, 3232235777 o 0xC0A80101"],
    ["AS15169 or 15169", "AS15169 vagy 15169", "AS15169 oder 15169", "AS15169 o 15169"],
    ["Format: _service._proto.name (for example _xmpp-server._tcp.example.com)", "Formátum: _service._proto.name (például _xmpp-server._tcp.example.com)", "Format: _service._proto.name (zum Beispiel _xmpp-server._tcp.example.com)", "Formato: _service._proto.name (por ejemplo _xmpp-server._tcp.example.com)"],
    ["Chrome preload list status", "Chrome preload-lista állapota", "Status der Chrome-Preload-Liste", "Estado de la lista de precarga de Chrome"],
    ["Certificate transparency history", "Tanúsítvány-átláthatósági előzmények", "Certificate-Transparency-Verlauf", "Historial de transparencia de certificados"],
    ["Changed", "Változott", "Geändert", "Cambiado"],
    ["…or hash text instead", "…vagy hash-elj szöveget", "…oder stattdessen Text hashen", "…o calcula el hash de un texto"],
    ["Query public DNS for an IPv4 PTR record.", "IPv4 PTR-rekord lekérdezése nyilvános DNS-ből.", "Fragt öffentliches DNS nach einem IPv4-PTR-Eintrag ab.", "Consulta el DNS público para obtener un registro PTR IPv4."],
    ["All local monitors · live checks at report time", "Minden helyi figyelő · élő ellenőrzés a jelentés készítésekor", "Alle lokalen Monitore · Live-Prüfungen beim Bericht", "Todos los monitores locales · comprobaciones en vivo al generar el informe"],

    /* -------------------------------------------------------- tool notes */
    ["A small built-in renderer (common Markdown subset), not a full CommonMark implementation. Raw HTML in the input is escaped.",
      "Beépített, egyszerű megjelenítő (a Markdown gyakori részhalmaza), nem teljes CommonMark-implementáció. A bemenet nyers HTML-je escape-elve jelenik meg.",
      "Ein kleiner integrierter Renderer (gängige Markdown-Teilmenge), keine vollständige CommonMark-Implementierung. Rohes HTML in der Eingabe wird escaped.",
      "Un renderizador integrado y sencillo (subconjunto habitual de Markdown), no una implementación completa de CommonMark. El HTML sin procesar de la entrada se escapa."],
    ["Browsers and serverless functions cannot send ICMP echo requests. This measures failed HTTP attempts, which reflects reachability but is not the same as ICMP packet loss.",
      "A böngészők és a szerver nélküli függvények nem tudnak ICMP echo kérést küldeni. Ez a sikertelen HTTP-kísérleteket méri: jelzi az elérhetőséget, de nem azonos az ICMP-csomagvesztéssel.",
      "Browser und serverlose Funktionen können keine ICMP-Echo-Anfragen senden. Gemessen werden fehlgeschlagene HTTP-Versuche – das zeigt Erreichbarkeit, ist aber nicht dasselbe wie ICMP-Paketverlust.",
      "Los navegadores y las funciones sin servidor no pueden enviar solicitudes de eco ICMP. Esto mide intentos HTTP fallidos: refleja la accesibilidad, pero no equivale a la pérdida de paquetes ICMP."],
    ["Browser monitors run while this page is open. Server-side scheduling requires environment configuration — check the live status below.",
      "A böngészős figyelők addig futnak, amíg ez az oldal nyitva van. A szerveroldali ütemezés környezeti beállítást igényel — nézd meg az alábbi élő állapotot.",
      "Browser-Monitore laufen, solange diese Seite offen ist. Serverseitige Planung erfordert Umgebungskonfiguration – siehe Live-Status unten.",
      "Los monitores del navegador funcionan mientras esta página esté abierta. La programación en el servidor requiere configuración del entorno; consulta el estado en vivo abajo."],
    ["Browser-local scheduler → NETFORGE HTTP check (page must stay open)", "Böngészős ütemező → NETFORGE HTTP-ellenőrzés (az oldal maradjon nyitva)", "Browser-lokaler Scheduler → NETFORGE-HTTP-Prüfung (Seite muss offen bleiben)", "Programador local del navegador → comprobación HTTP de NETFORGE (la página debe seguir abierta)"],
    ["Browse all 131 tools. Public lookup availability and browser access policies can vary.",
      "Böngészd mind a 131 eszközt. A nyilvános szolgáltatások elérhetősége és a böngésző hozzáférési szabályai eltérhetnek.",
      "Alle 131 Werkzeuge durchsuchen. Verfügbarkeit öffentlicher Dienste und Browser-Zugriffsregeln können variieren.",
      "Explora las 131 herramientas. La disponibilidad de los servicios públicos y las políticas de acceso del navegador pueden variar."],
    ["CORS is simulated server-side by sending an Origin header. Browsers also enforce Private Network Access and mixed-content rules that this test cannot reproduce.",
      "A CORS-t a szerver szimulálja Origin fejléc küldésével. A böngészők emellett Private Network Access és vegyes tartalom szabályokat is érvényesítenek, amelyeket ez a teszt nem tud újraalkotni.",
      "CORS wird serverseitig durch Senden eines Origin-Headers simuliert. Browser erzwingen zusätzlich Private-Network-Access- und Mixed-Content-Regeln, die dieser Test nicht abbilden kann.",
      "CORS se simula en el servidor enviando una cabecera Origin. Los navegadores además aplican reglas de Private Network Access y contenido mixto que esta prueba no puede reproducir."],
    ["Checks are made from this browser through the NETFORGE API and recorded in local storage. They stop when the page is closed — see the scheduler panel.",
      "Az ellenőrzések ebből a böngészőből futnak a NETFORGE API-n keresztül, és a helyi tárolóba kerülnek. Az oldal bezárásával leállnak — lásd az ütemező panelt.",
      "Die Prüfungen laufen aus diesem Browser über die NETFORGE-API und werden im lokalen Speicher abgelegt. Sie stoppen, wenn die Seite geschlossen wird – siehe Scheduler-Panel.",
      "Las comprobaciones se hacen desde este navegador a través de la API de NETFORGE y se guardan en el almacenamiento local. Se detienen al cerrar la página; consulta el panel del programador."],
    ["Data attribution is shown on every tool. Public mirrors can be stale or wrong; verify critical routing and certificate facts against the authoritative registry.",
      "Minden eszköz feltünteti az adatforrását. A nyilvános tükrök elavultak vagy hibásak lehetnek; az útvonalazási és tanúsítványadatokat ellenőrizd a hiteles nyilvántartásban.",
      "Die Datenquelle steht bei jedem Werkzeug. Öffentliche Mirrors können veraltet oder falsch sein; kritische Routing- und Zertifikatsdaten im offiziellen Register prüfen.",
      "Cada herramienta indica su fuente de datos. Los espejos públicos pueden estar desactualizados o ser erróneos; verifica los datos de enrutamiento y certificados en el registro oficial."],
    ["Detects any byte change in the served HTML, including timestamps and nonce tokens. Pages with per-request markup will always report a change — use it for stable content or compare a specific API endpoint.",
      "A kiszolgált HTML bármilyen bájtváltozását észleli, az időbélyegeket és a nonce tokeneket is. A kérésenként változó jelölésű oldalak mindig változást jeleznek — stabil tartalomhoz vagy konkrét API-végponthoz használd.",
      "Erkennt jede Byte-Änderung im ausgelieferten HTML, auch Zeitstempel und Nonce-Token. Seiten mit Markup pro Request melden immer eine Änderung – für stabile Inhalte oder einen konkreten API-Endpunkt verwenden.",
      "Detecta cualquier cambio de byte en el HTML servido, incluidos marcadores de tiempo y tokens nonce. Las páginas con marcado distinto en cada petición siempre indicarán un cambio; úsalo con contenido estable o compara un endpoint concreto de la API."],
    ["Every tool states its data source under the result. Local tools never send input anywhere.",
      "Minden eszköz az eredmény alatt megadja az adatforrását. A helyi eszközök soha nem küldik el a bemenetet.",
      "Jedes Werkzeug nennt seine Datenquelle unter dem Ergebnis. Lokale Werkzeuge senden Eingaben nie irgendwohin.",
      "Cada herramienta indica su fuente bajo el resultado. Las herramientas locales nunca envían la entrada a ningún sitio."],
    ["Focused network utility with clear results.", "Fókuszált hálózati eszköz áttekinthető eredményekkel.", "Fokussiertes Netzwerkwerkzeug mit klaren Ergebnissen.", "Utilidad de red centrada con resultados claros."],
    ["History stores the input values and a small result snapshot (up to 20 KB) per run, capped at 80 entries. Clear it at any time; nothing is sent to a server.",
      "Az előzmények futásonként tárolják a bemenetet és egy kis eredménymásolatot (max. 20 KB), legfeljebb 80 bejegyzésig. Bármikor törölhető; semmi nem kerül szerverre.",
      "Der Verlauf speichert pro Lauf die Eingaben und einen kleinen Ergebnis-Snapshot (bis 20 KB), maximal 80 Einträge. Jederzeit löschbar; nichts wird an einen Server gesendet.",
      "El historial guarda por ejecución la entrada y una pequeña instantánea del resultado (hasta 20 KB), con un máximo de 80 entradas. Se puede borrar en cualquier momento; nada se envía a un servidor."],
    ["NETFORGE does not re-implement DNSSEC cryptography. The AD flag is set by the validating resolver (Google or Cloudflare); the DS/DNSKEY records show whether the zone is signed and delegated securely.",
      "A NETFORGE nem implementálja újra a DNSSEC kriptográfiát. Az AD-jelzőt az érvényesítő feloldó (Google vagy Cloudflare) állítja be; a DS/DNSKEY rekordok mutatják, hogy a zóna alá van-e írva és biztonságosan delegált-e.",
      "NETFORGE implementiert die DNSSEC-Kryptografie nicht neu. Das AD-Flag setzt der validierende Resolver (Google oder Cloudflare); DS/DNSKEY-Einträge zeigen, ob die Zone signiert und sicher delegiert ist.",
      "NETFORGE no reimplementa la criptografía DNSSEC. El flag AD lo establece el resolutor validador (Google o Cloudflare); los registros DS/DNSKEY muestran si la zona está firmada y delegada de forma segura."],
    ["No database, build step or account is required. Monitoring optionally uses a Redis-compatible REST store.",
      "Nem kell adatbázis, build-lépés vagy fiók. A monitorozás opcionálisan Redis-kompatibilis REST-tárolót használ.",
      "Keine Datenbank, kein Build-Schritt, kein Konto nötig. Die Überwachung nutzt optional einen Redis-kompatiblen REST-Speicher.",
      "No se necesita base de datos, compilación ni cuenta. La monitorización usa opcionalmente un almacén REST compatible con Redis."],
    ["No simulated uptime. Percentages are computed only from checks this browser recorded. Closing the tab stops local monitoring; use the Monitoring page for the optional server scheduler.",
      "Nincs szimulált rendelkezésre állás. A százalékok csak az ebben a böngészőben rögzített ellenőrzésekből számolódnak. A lap bezárása leállítja a helyi monitorozást; a szerveroldali ütemezéshez nyisd meg a Monitorozás oldalt.",
      "Keine simulierte Verfügbarkeit. Prozentwerte stammen nur aus Prüfungen, die dieser Browser aufgezeichnet hat. Das Schließen des Tabs stoppt die lokale Überwachung; für den serverseitigen Scheduler die Monitoring-Seite öffnen.",
      "Sin disponibilidad simulada. Los porcentajes se calculan solo con las comprobaciones registradas por este navegador. Cerrar la pestaña detiene la monitorización local; usa la página Monitorización para el programador del servidor."],
    ["Not a threat score. Absence from these lists is not proof of a clean reputation, and Spamhaus refuses queries from public resolvers, so it usually reports unavailable here.",
      "Ez nem fenyegetettségi pontszám. A listákról való hiány nem bizonyítja a tiszta hírnevet, a Spamhaus pedig elutasítja a nyilvános feloldók kéréseit, ezért itt általában nem elérhető.",
      "Kein Bedrohungs-Score. Das Fehlen in diesen Listen beweist keine saubere Reputation, und Spamhaus lehnt Anfragen öffentlicher Resolver ab – hier daher meist nicht verfügbar.",
      "No es una puntuación de amenaza. No aparecer en estas listas no prueba una reputación limpia, y Spamhaus rechaza las consultas de resolutores públicos, por lo que aquí suele no estar disponible."],
    ["Patterns run in your browser with JavaScript regex semantics. Catastrophic backtracking can freeze the tab; keep patterns bounded when testing untrusted input.",
      "A minták a böngésződben futnak JavaScript regex-szemantikával. A katasztrofális visszalépés lefagyaszthatja a lapot; nem megbízható bemenetnél tartsd korlátok között a mintát.",
      "Muster laufen im Browser mit JavaScript-Regex-Semantik. Katastrophales Backtracking kann den Tab einfrieren; bei nicht vertrauenswürdiger Eingabe Muster begrenzen.",
      "Los patrones se ejecutan en tu navegador con la semántica de regex de JavaScript. El retroceso catastrófico puede bloquear la pestaña; limita los patrones con entradas no fiables."],
    ["RPKI validates route origin authorisation (ROA). \"unknown\" means no ROA covers this prefix — it is not the same as invalid.",
      "Az RPKI az útvonal-eredet engedélyezést (ROA) ellenőrzi. Az \"unknown\" azt jelenti, hogy erre a prefixre nincs ROA — ez nem azonos az érvénytelennel.",
      "RPKI prüft die Route-Origin-Authorisation (ROA). \"unknown\" bedeutet, dass keine ROA dieses Präfix abdeckt – nicht gleichbedeutend mit ungültig.",
      "RPKI valida la autorización de origen de ruta (ROA). \"unknown\" significa que ninguna ROA cubre este prefijo; no es lo mismo que inválido."],
    ["Results can be copied, downloaded as TXT/JSON/CSV, or printed to PDF.",
      "Az eredmény másolható, TXT/JSON/CSV formátumban letölthető vagy PDF-be nyomtatható.",
      "Ergebnisse lassen sich kopieren, als TXT/JSON/CSV herunterladen oder als PDF drucken.",
      "Los resultados se pueden copiar, descargar como TXT/JSON/CSV o imprimir en PDF."],
    ["Server-side network access is required for DNS over arbitrary types, TLS chain inspection, OCSP, RPKI, CT and SSRF-guarded website fetching. Browsers cannot do these directly.",
      "Tetszőleges DNS-rekordtípusokhoz, TLS-lánc vizsgálatához, OCSP-hoz, RPKI-hoz, CT-hez és SSRF-védett weboldal-letöltéshez szerveroldali hálózati hozzáférés kell. A böngészők ezt nem tudják közvetlenül.",
      "Für DNS beliebiger Typen, TLS-Kettenprüfung, OCSP, RPKI, CT und SSRF-geschütztes Website-Abrufen ist serverseitiger Netzzugriff nötig. Browser können das nicht direkt.",
      "Para DNS de tipos arbitrarios, inspección de cadena TLS, OCSP, RPKI, CT y descarga protegida contra SSRF se necesita acceso de red del servidor. Los navegadores no pueden hacerlo directamente."],
    ["Shortcuts work anywhere except while typing in a field.", "A gyorsbillentyűk mindenhol működnek, kivéve amikor egy mezőbe írsz.", "Tastenkürzel funktionieren überall, außer beim Tippen in einem Feld.", "Los atajos funcionan en cualquier lugar excepto al escribir en un campo."],
    ["Standard 5-field cron (minute hour day month weekday) or 6-field with seconds. Supports *, lists, ranges and /steps. Named months/weekdays, @reboot and L/W/# syntax are not supported.",
      "Szabványos 5 mezős cron (perc óra nap hónap hét napja) vagy 6 mezős, másodpercekkel. Támogatja a *, listákat, tartományokat és /lépéseket. Elnevezett hónapok/hétnapok, @reboot és L/W/# szintaxis nem támogatott.",
      "Standard-5-Feld-Cron (Minute Stunde Tag Monat Wochentag) oder 6 Felder mit Sekunden. Unterstützt *, Listen, Bereiche und /Schritte. Benannte Monate/Wochentage, @reboot und L/W/#-Syntax werden nicht unterstützt.",
      "Cron estándar de 5 campos (minuto hora día mes día de semana) o 6 con segundos. Admite *, listas, rangos y /pasos. No se admiten meses/días con nombre, @reboot ni la sintaxis L/W/#."],
    ["Star a tool to pin it to Favorites; history keeps the last 80 runs in this browser.",
      "Csillagozz meg egy eszközt a Kedvencekhez; az előzmények az utolsó 80 futást őrzik ebben a böngészőben.",
      "Ein Werkzeug mit dem Stern zu den Favoriten hinzufügen; der Verlauf speichert die letzten 80 Läufe in diesem Browser.",
      "Marca una herramienta con la estrella para añadirla a Favoritos; el historial guarda las últimas 80 ejecuciones en este navegador."],
    ["Subset parser: block mappings, sequences, quoted/plain scalars, comments. Anchors, aliases, merge keys and block scalars (| and >) are not supported.",
      "Részhalmaz-értelmező: blokk-leképezések, sorozatok, idézőjeles/sima skalárok, megjegyzések. Horgonyok, aliasok, merge kulcsok és blokk-skálák (| és >) nem támogatottak.",
      "Teilmenge-Parser: Block-Mappings, Sequenzen, gequotete/ einfache Skalare, Kommentare. Anker, Aliasse, Merge-Keys und Block-Skalare (| und >) werden nicht unterstützt.",
      "Analizador de subconjunto: mapeos de bloque, secuencias, escalares entre comillas o simples, comentarios. No se admiten anclas, alias, claves merge ni escalares de bloque (| y >)."],
    ["The signature is not verified — this is a claims/timing inspection, not authentication. Never trust an unverified token for authorization.",
      "Az aláírás nincs ellenőrizve — ez a claims/időzítés vizsgálata, nem hitelesítés. Soha ne bízz meg egy ellenőrizetlen tokenben engedélyezéshez.",
      "Die Signatur wird nicht geprüft – dies ist eine Claims-/Zeitprüfung, keine Authentifizierung. Ein ungeprüftes Token nie zur Autorisierung verwenden.",
      "La firma no se verifica: es una inspección de claims y tiempos, no una autenticación. Nunca confíes en un token sin verificar para autorizar."],
    ["There is no fake background worker here. The server scheduler only runs when a Redis-compatible store and cron secret are configured on the deployment; until then, only browser-local monitors run.",
      "Itt nincs hamis háttérfolyamat. A szerveroldali ütemező csak akkor fut, ha a telepítésen be van állítva egy Redis-kompatibilis tároló és cron titok; addig csak a böngészős figyelők futnak.",
      "Hier gibt es keinen gefakten Hintergrund-Worker. Der Server-Scheduler läuft nur, wenn im Deployment ein Redis-kompatibler Speicher und ein Cron-Secret konfiguriert sind; bis dahin laufen nur browser-lokale Monitore.",
      "Aquí no hay ningún worker de fondo simulado. El programador del servidor solo funciona si el despliegue tiene un almacén compatible con Redis y un secreto de cron; hasta entonces solo funcionan los monitores locales del navegador."],
    ["These are NETFORGE structural checks, not a W3C conformance run. The official validator is frequently rate-limited for automated use, so its verdict is not claimed here.",
      "Ezek NETFORGE szerkezeti ellenőrzések, nem W3C megfelelőségi vizsgálat. A hivatalos validátor automatizált használatnál gyakran korlátoz, ezért itt nem állítjuk annak ítéletét.",
      "Dies sind strukturelle NETFORGE-Prüfungen, kein W3C-Konformitätstest. Der offizielle Validator limitiert automatisierte Nutzung häufig, daher wird sein Urteil hier nicht beansprucht.",
      "Son comprobaciones estructurales de NETFORGE, no una prueba de conformidad W3C. El validador oficial suele limitar el uso automatizado, así que aquí no se asume su veredicto."],
    ["This is a server-side measurement of resource latency, not a browser render timeline. Browsers prioritise, reuse connections and execute JavaScript, which changes real waterfall shape.",
      "Ez szerveroldali erőforrás-késleltetés-mérés, nem böngészős renderelési idővonal. A böngészők priorizálnak, kapcsolatot újrahasználnak és JavaScriptet futtatnak, ami megváltoztatja a valódi vízesés alakját.",
      "Dies ist eine serverseitige Messung der Ressourcenlatenz, keine Browser-Render-Timeline. Browser priorisieren, nutzen Verbindungen wieder und führen JavaScript aus – das verändert die echte Waterfall-Form.",
      "Es una medición de latencia de recursos en el servidor, no una línea de tiempo de renderizado del navegador. Los navegadores priorizan, reutilizan conexiones y ejecutan JavaScript, lo que cambia la forma real del waterfall."],
    ["Use ⌘K / Ctrl+K to search all tools, or the category links in the sidebar.",
      "A ⌘K / Ctrl+K kombinációval kereshetsz az összes eszköz között, vagy használd az oldalsáv kategóriáit.",
      "Mit ⌘K / Ctrl+K alle Werkzeuge durchsuchen oder die Kategorien in der Seitenleiste nutzen.",
      "Usa ⌘K / Ctrl+K para buscar en todas las herramientas o los enlaces de categoría de la barra lateral."],
    ["HTTP/3 runs over QUIC (UDP). A browser-based or Node HTTP probe cannot complete a QUIC handshake here, so NETFORGE reports whether the server advertises h3 rather than claiming a negotiated connection.",
      "A HTTP/3 QUIC-en (UDP) fut. Böngészős vagy Node HTTP-próba itt nem tud QUIC-kézfogást végrehajtani, ezért a NETFORGE azt jelzi, hogy a szerver hirdet-e h3-at, nem pedig tárgyalt kapcsolatot állít.",
      "HTTP/3 läuft über QUIC (UDP). Eine Browser- oder Node-HTTP-Probe kann hier keinen QUIC-Handshake abschließen, daher meldet NETFORGE, ob der Server h3 ankündigt, statt eine ausgehandelte Verbindung zu behaupten.",
      "HTTP/3 funciona sobre QUIC (UDP). Una sonda HTTP de navegador o Node no puede completar aquí un handshake QUIC, así que NETFORGE indica si el servidor anuncia h3 en lugar de afirmar una conexión negociada."],
    ["• A browser's own TLS trust store. The server validates with OpenSSL.",
      "• A böngésző saját TLS-bizalmi tárolója. A szerver OpenSSL-lel ellenőriz.",
      "• Der eigene TLS-Truststore des Browsers. Der Server validiert mit OpenSSL.",
      "• El almacén de confianza TLS del propio navegador. El servidor valida con OpenSSL."],
    ["• HTTP/3 handshakes. NETFORGE reads the alt-svc advertisement and says so explicitly.",
      "• HTTP/3 kézfogások. A NETFORGE az alt-svc hirdetményt olvassa, és ezt egyértelműen jelzi.",
      "• HTTP/3-Handshakes. NETFORGE liest die alt-svc-Ankündigung und sagt das ausdrücklich.",
      "• Handshakes HTTP/3. NETFORGE lee el anuncio alt-svc y lo indica explícitamente."],
    ["• ICMP ping and UDP traceroute from the browser. Globalping probes can run these; the local ping tool uses HTTP requests.",
      "• ICMP ping és UDP traceroute a böngészőből. A Globalping próbák futtathatják ezeket; a helyi ping eszköz HTTP-kéréseket használ.",
      "• ICMP-Ping und UDP-Traceroute aus dem Browser. Globalping-Proben können das; das lokale Ping-Werkzeug nutzt HTTP-Anfragen.",
      "• Ping ICMP y traceroute UDP desde el navegador. Las sondas Globalping pueden hacerlo; la herramienta de ping local usa peticiones HTTP."],
    ["• Nested resources loaded by JavaScript. HTML analysis sees the initial document.",
      "• JavaScript által betöltött beágyazott erőforrások. A HTML-elemzés a kezdeti dokumentumot látja.",
      "• Von JavaScript geladene verschachtelte Ressourcen. Die HTML-Analyse sieht das initiale Dokument.",
      "• Recursos anidados cargados por JavaScript. El análisis HTML ve el documento inicial."],
    ["• Other users' DNS caches. The cache checker compares public resolvers only.",
      "• Más felhasználók DNS-gyorsítótárai. A gyorsítótár-ellenőrző csak nyilvános feloldókat hasonlít össze.",
      "• DNS-Caches anderer Nutzer. Der Cache-Checker vergleicht nur öffentliche Resolver.",
      "• Cachés DNS de otros usuarios. El comprobador de caché solo compara resolutores públicos."],
    ["• W3C conformance. HTML checks are structural and labelled as such.",
      "• W3C megfelelőség. A HTML-ellenőrzések szerkezetiek, és ezt jelzik is.",
      "• W3C-Konformität. HTML-Prüfungen sind strukturell und als solche gekennzeichnet.",
      "• Conformidad W3C. Las comprobaciones HTML son estructurales y así se indica."],

    /* ----------------------------------------------------- data sources */
    ["Direct TLS handshake from the NETFORGE server (Node TLS stack)", "Közvetlen TLS-kézfogás a NETFORGE szerverről (Node TLS-verem)", "Direkter TLS-Handshake vom NETFORGE-Server (Node-TLS-Stack)", "Handshake TLS directo desde el servidor de NETFORGE (pila TLS de Node)"],
    ["Server-side HTTP requests to the target (SSRF-guarded, private ranges blocked)", "Szerveroldali HTTP-kérések a célra (SSRF-védelem, privát tartományok tiltva)", "Serverseitige HTTP-Anfragen an das Ziel (SSRF-geschützt, private Bereiche gesperrt)", "Peticiones HTTP del servidor al destino (protegido contra SSRF, rangos privados bloqueados)"],
    ["Live TLS chain + CertSpotter certificate transparency", "Élő TLS-lánc + CertSpotter tanúsítvány-átláthatóság", "Live-TLS-Kette + CertSpotter Certificate Transparency", "Cadena TLS en vivo + transparencia de certificados CertSpotter"],
    ["Live TLS handshake · recorded locally", "Élő TLS-kézfogás · helyben rögzítve", "Live-TLS-Handshake · lokal aufgezeichnet", "Handshake TLS en vivo · registrado localmente"],
    ["Local calculation in your browser", "Helyi számítás a böngésződben", "Lokale Berechnung im Browser", "Cálculo local en tu navegador"],
    ["Local calculation with documented header sizes", "Helyi számítás dokumentált fejlécméretekkel", "Lokale Berechnung mit dokumentierten Header-Größen", "Cálculo local con tamaños de cabecera documentados"],
    ["Processed locally in your browser — nothing is uploaded", "Helyben, a böngésződben feldolgozva — semmi nem töltődik fel", "Lokal im Browser verarbeitet – nichts wird hochgeladen", "Procesado localmente en tu navegador: nada se sube"],
    ["Web Crypto in your browser for PEM input · live TLS handshake for host input", "Web Crypto a böngésződben PEM-bemenethez · élő TLS-kézfogás hoszt bemenethez", "Web Crypto im Browser für PEM-Eingabe · Live-TLS-Handshake für Host-Eingabe", "Web Crypto en tu navegador para entrada PEM · handshake TLS en vivo para un host"],
    ["HTTP body SHA-256 from the NETFORGE server", "HTTP-törzs SHA-256 a NETFORGE szerverről", "HTTP-Body-SHA-256 vom NETFORGE-Server", "SHA-256 del cuerpo HTTP desde el servidor de NETFORGE"],
    ["HTTP response headers + redirect chain", "HTTP válaszfejlécek + átirányítási lánc", "HTTP-Response-Header + Redirect-Kette", "Cabeceras HTTP de respuesta + cadena de redirecciones"],
    ["HTML meta tags + image fetch · no social platform contacted", "HTML meta tagek + képek letöltése · közösségi platform nincs meghívva", "HTML-Meta-Tags + Bildabruf · keine Social-Plattform kontaktiert", "Metaetiquetas HTML + descarga de imágenes · sin contactar plataformas sociales"],
    ["HTTPS availability + latency", "HTTPS-elérhetőség + késleltetés", "HTTPS-Verfügbarkeit + Latenz", "Disponibilidad HTTPS + latencia"],
    ["DNS records, DNSSEC AD flag, cache comparison", "DNS-rekordok, DNSSEC AD-jelző, gyorsítótár-összehasonlítás", "DNS-Einträge, DNSSEC-AD-Flag, Cache-Vergleich", "Registros DNS, flag AD de DNSSEC, comparación de caché"],
    ["DNS record type (DNS checks only)", "DNS-rekordtípus (csak DNS-ellenőrzésekhez)", "DNS-Recordtyp (nur DNS-Prüfungen)", "Tipo de registro DNS (solo comprobaciones DNS)"],
    ["DNS blocklists via DNS-over-HTTPS · RIPEstat routing", "DNS-blokklisták DNS-over-HTTPS-szel · RIPEstat útvonalazás", "DNS-Blocklisten über DNS-over-HTTPS · RIPEstat-Routing", "Listas de bloqueo DNS vía DNS-over-HTTPS · enrutamiento RIPEstat"],
    ["IP/domain/ASN registration data", "IP/domain/ASN regisztrációs adatok", "IP-/Domain-/ASN-Registrierungsdaten", "Datos de registro de IP/dominio/ASN"],
    ["IP geolocation comparison", "IP-helymeghatározás összehasonlítása", "IP-Geolokalisierungsvergleich", "Comparación de geolocalización IP"],
    ["Prefixes, ASN holders, neighbours, RPKI validation", "Prefixek, ASN-tulajdonosok, szomszédok, RPKI-ellenőrzés", "Präfixe, ASN-Inhaber, Nachbarn, RPKI-Validierung", "Prefijos, titulares de ASN, vecinos, validación RPKI"],
    ["Routing ownership & RPKI", "Útvonal-tulajdonos és RPKI", "Routing-Inhaber & RPKI", "Titularidad de rutas y RPKI"],
    ["TLS & certificate", "TLS és tanúsítvány", "TLS & Zertifikat", "TLS y certificado"],
    ["TLS certificate validity", "TLS-tanúsítvány érvényessége", "TLS-Zertifikatsgültigkeit", "Validez del certificado TLS"],
    ["CertSpotter CT API (crt.sh fallback)", "CertSpotter CT API (crt.sh tartalék)", "CertSpotter-CT-API (crt.sh als Fallback)", "API CT de CertSpotter (respaldo crt.sh)"],
    ["CT fallback only", "Csak CT-tartalék", "Nur CT-Fallback", "Solo respaldo CT"],
    ["Repeated live HTTP requests via the NETFORGE API", "Ismételt élő HTTP-kérések a NETFORGE API-n keresztül", "Wiederholte Live-HTTP-Anfragen über die NETFORGE-API", "Peticiones HTTP repetidas en vivo mediante la API de NETFORGE"],
    ["RIPEstat prefix-overview (RIS/WHOIS data)", "RIPEstat prefix-overview (RIS/WHOIS adat)", "RIPEstat prefix-overview (RIS/WHOIS-Daten)", "RIPEstat prefix-overview (datos RIS/WHOIS)"],
    ["hstspreload.org status API + live HTTP response", "hstspreload.org állapot API + élő HTTP-válasz", "hstspreload.org-Status-API + Live-HTTP-Antwort", "API de estado de hstspreload.org + respuesta HTTP en vivo"],
    ["negotiated parameters", "tárgyalt paraméterek", "ausgehandelte Parameter", "parámetros negociados"],
    ["one handshake per version", "verziónként egy kézfogás", "ein Handshake pro Version", "un handshake por versión"],
    ["validation performed by the recursive resolver", "az érvényesítést a rekurzív feloldó végzi", "Validierung durch den rekursiven Resolver", "validación realizada por el resolutor recursivo"],
    ["published locally", "helyben rögzítve", "lokal aufgezeichnet", "registrado localmente"],
    ["recorded locally", "helyben rögzítve", "lokal aufgezeichnet", "registrado localmente"],
    ["no social platform contacted", "közösségi platform nincs meghívva", "keine Social-Plattform kontaktiert", "sin contactar plataformas sociales"],
    ["first 8 KB read locally", "az első 8 KB helyben olvasva", "erste 8 KB lokal gelesen", "primeros 8 KB leídos localmente"],
    ["live TLS handshake for host input", "élő TLS-kézfogás hoszt bemenethez", "Live-TLS-Handshake für Host-Eingabe", "handshake TLS en vivo para un host"],
    ["failure counting", "hibaszámlálás", "Fehlerzählung", "recuento de fallos"],
    ["cache comparison", "gyorsítótár-összehasonlítás", "Cache-Vergleich", "comparación de caché"],
    ["approximate", "hozzávetőleges", "ungefähr", "aproximada"],
    ["IPinfo fallback", "IPinfo tartalék", "IPinfo-Fallback", "respaldo IPinfo"],
    ["CSP response header", "CSP válaszfejléc", "CSP-Response-Header", "cabecera de respuesta CSP"],
    ["Origin header simulation", "Origin fejléc szimulálása", "Origin-Header-Simulation", "simulación de cabecera Origin"],
    ["Set-Cookie headers", "Set-Cookie fejlécek", "Set-Cookie-Header", "cabeceras Set-Cookie"],
    ["XML parsed on the server", "XML feldolgozása a szerveren", "XML-Parsing auf dem Server", "XML analizado en el servidor"],
    ["alt-svc response header", "alt-svc válaszfejléc", "alt-svc-Response-Header", "cabecera de respuesta alt-svc"],
    ["conditional GET with ETag / Last-Modified", "feltételes GET ETag / Last-Modified fejléccel", "bedingter GET mit ETag / Last-Modified", "GET condicional con ETag / Last-Modified"],
    ["downloaded document analysed on the server", "a letöltött dokumentum elemzése a szerveren", "heruntergeladenes Dokument serverseitig analysiert", "documento descargado analizado en el servidor"],
    ["explicit Accept-Encoding probes", "explicit Accept-Encoding próbák", "explizite Accept-Encoding-Proben", "pruebas explícitas de Accept-Encoding"],
    ["fetched from /robots.txt", "/robots.txt letöltve", "aus /robots.txt geladen", "obtenido de /robots.txt"],
    ["first 15 images downloaded up to 200 KB each", "az első 15 kép letöltése, egyenként max. 200 KB", "erste 15 Bilder bis je 200 KB geladen", "primeras 15 imágenes hasta 200 KB cada una"],
    ["icon files downloaded (first 64 KB)", "ikonfájlok letöltve (első 64 KB)", "Icon-Dateien geladen (erste 64 KB)", "archivos de icono descargados (primeros 64 KB)"],
    ["initial HTML scan", "kezdeti HTML-vizsgálat", "initialer HTML-Scan", "escaneo HTML inicial"],
    ["manual redirect following", "manuális átirányítás-követés", "manuelles Weiterleitungsfolgen", "seguimiento manual de redirecciones"],
    ["parallel server-side fetches, first 12 resources", "párhuzamos szerveroldali letöltések, az első 12 erőforrás", "parallele serverseitige Abrufe, erste 12 Ressourcen", "descargas paralelas del servidor, primeros 12 recursos"],
    ["repeated HEAD requests", "ismételt HEAD-kérések", "wiederholte HEAD-Anfragen", "peticiones HEAD repetidas"],

    /* ------------------------------------------------------- table keys */
    ["city", "város", "Stadt", "ciudad"],
    ["country", "ország", "Land", "país"],
    ["isp", "szolgáltató", "Anbieter", "proveedor"],
    ["org", "szervezet", "Organisation", "organización"],
    ["name", "név", "Name", "nombre"],
    ["status", "állapot", "Status", "estado"],
    ["storage", "tárolóhely", "Speicher", "almacenamiento"],
    ["timezone", "időzóna", "Zeitzone", "zona horaria"],
    ["uptime", "rendelkezésre állás", "Verfügbarkeit", "disponibilidad"],
    ["used", "használt", "genutzt", "usado"],
    ["when", "mikor", "wann", "cuándo"],
    ["purpose", "cél", "Zweck", "propósito"],
    ["required", "kötelező", "erforderlich", "requerido"],
    ["result", "eredmény", "Ergebnis", "resultado"],
    ["source", "forrás", "Quelle", "fuente"],
    ["sets", "beállítja a", "setzt", "establece"],
    ["cost", "költség", "Kosten", "coste"],
    ["effect", "hatás", "Auswirkung", "efecto"],
    ["family", "család", "Familie", "familia"],
    ["last", "utolsó", "letzte", "último"],
    ["monitor", "figyelő", "Monitor", "monitor"],
    ["platform", "platform", "Plattform", "plataforma"],
    ["tool", "eszköz", "Werkzeug", "herramienta"],
    ["contents", "tartalom", "Inhalt", "contenido"],
    ["public IP", "nyilvános IP", "öffentliche IP", "IP pública"],
    ["Label", "Címke", "Label", "Etiqueta"],
    ["Network", "Hálózat", "Netzwerk", "Red"],
    ["Web", "Web", "Web", "Web"],
    ["Advanced", "Speciális", "Erweitert", "Avanzado"],
    ["Optional", "Opcionális", "Optional", "Opcional"],
    ["Original", "Eredeti", "Original", "Original"],
    ["Free", "Ingyenes", "Kostenlos", "Gratis"],
    ["Free tier", "Ingyenes csomag", "Kostenloser Tarif", "Plan gratuito"],
    ["Free tiers", "Ingyenes csomagok", "Kostenlose Tarife", "Planes gratuitos"],
    ["Free quota / optional token", "Ingyenes keret / opcionális token", "Kostenloses Kontingent / optionales Token", "Cuota gratuita / token opcional"],
    ["Free, no key", "Ingyenes, kulcs nélkül", "Kostenlos, ohne Schlüssel", "Gratis, sin clave"],
    ["Free, frequently unavailable", "Ingyenes, gyakran nem elérhető", "Kostenlos, oft nicht verfügbar", "Gratis, a menudo no disponible"],
    ["Higher Globalping quota", "Nagyobb Globalping-keret", "Höheres Globalping-Kontingent", "Mayor cuota de Globalping"],
    ["Authorises GET /api/monitor?cron=1", "Engedélyezi a GET /api/monitor?cron=1 kérést", "Autorisiert GET /api/monitor?cron=1", "Autoriza GET /api/monitor?cron=1"],
    ["Authorises monitor writes (X-Monitor-Token)", "Engedélyezi a figyelő írásokat (X-Monitor-Token)", "Autorisiert Monitor-Schreibzugriffe (X-Monitor-Token)", "Autoriza escrituras de monitores (X-Monitor-Token)"],
    ["Storage auth token", "Tároló hitelesítési token", "Speicher-Auth-Token", "Token de autenticación del almacén"],
    ["Storage endpoint for scheduled checks", "Tároló végpont az ütemezett ellenőrzésekhez", "Speicher-Endpunkt für geplante Prüfungen", "Endpoint de almacén para comprobaciones programadas"],
    ["NETFORGE /api/monitor (Upstash/Vercel KV REST + cron secret)", "NETFORGE /api/monitor (Upstash/Vercel KV REST + cron titok)", "NETFORGE /api/monitor (Upstash/Vercel KV REST + Cron-Secret)", "NETFORGE /api/monitor (Upstash/Vercel KV REST + secreto de cron)"],
    ["AdGuard DNS (no filtering)", "AdGuard DNS (szűrés nélkül)", "AdGuard DNS (ohne Filterung)", "AdGuard DNS (sin filtrado)"],
    ["QR Code Generator", "QR-kód generátor", "QR-Code-Generator", "Generador de códigos QR"],
    ["Website Pinger", "Weboldal-pingelő", "Website-Pinger", "Pinger de sitios web"],

    /* ------------------------------------------------ sidebar categories */
    ["◈ Advanced DNS Tools", "◈ Fejlett DNS-eszközök", "◈ Erweiterte DNS-Werkzeuge", "◈ Herramientas DNS avanzadas"],
    ["◈ Advanced Developer Utilities", "◈ Fejlett fejlesztői eszközök", "◈ Erweiterte Entwickler-Werkzeuge", "◈ Utilidades avanzadas de desarrollo"],
    ["◈ Advanced IP & Routing", "◈ Fejlett IP és útvonalazás", "◈ Erweiterte IP- & Routing-Tools", "◈ IP y enrutamiento avanzados"],
    ["◈ Advanced Website Analyzer", "◈ Fejlett weboldal-elemző", "◈ Erweiterter Website-Analysator", "◈ Analizador web avanzado"],
    ["◈ DNS & network", "◈ DNS és hálózat", "◈ DNS & Netzwerk", "◈ DNS y red"],
    ["◈ IP tools", "◈ IP-eszközök", "◈ IP-Werkzeuge", "◈ Herramientas IP"],
    ["◈ Network Monitoring", "◈ Hálózati monitorozás", "◈ Netzwerküberwachung", "◈ Monitorización de red"],
    ["◈ SSL & Certificate Intelligence", "◈ SSL- és tanúsítvány-elemzés", "◈ SSL- & Zertifikats-Intelligenz", "◈ SSL e inteligencia de certificados"],
    ["◈ Web & security", "◈ Web és biztonság", "◈ Web & Sicherheit", "◈ Web y seguridad"],

    /* ------------------------------------------------ documentation page */
    ["Static frontend (", "Statikus frontend (", "Statisches Frontend (", "Frontend estático ("],
    [") with Vercel Node functions in", ") Vercel Node-függvényekkel a", ") mit Vercel-Node-Funktionen in", ") con funciones Node de Vercel en"],
    ["Push the repository to Vercel. Static assets are served directly;", "Told fel a repót Vercelre. A statikus fájlokat közvetlenül szolgálja ki;", "Repository zu Vercel pushen. Statische Assets werden direkt ausgeliefert;", "Sube el repositorio a Vercel. Los archivos estáticos se sirven directamente;"],
    ["becomes Node serverless functions automatically.", "automatikusan Node serverless függvényekké válik.", "wird automatisch zu Node-Serverless-Funktionen.", "se convierte automáticamente en funciones serverless de Node."],
    ["to 30 s for network checks.", "értékét 30 s-re hálózati ellenőrzéseknél.", "auf 30 s für Netzwerkprüfungen.", "en 30 s para comprobaciones de red."],
    ["(no dependencies, Node 20+).", "(nincs függőség, Node 20+).", "(keine Abhängigkeiten, Node 20+).", "(sin dependencias, Node 20+)."],
    ["See", "Lásd", "Siehe", "Ver"],
    ["for endpoint contracts.", "— a végpontok leírásához.", "für Endpunkt-Verträge.", "para los contratos de los endpoints."],

    /* --------------------------------------------- long field-level notes */
    ["RFC 6960 OCSP request to the certificate AIA responder", "RFC 6960 OCSP-kérés a tanúsítvány AIA-válaszadójához", "RFC-6960-OCSP-Anfrage an den AIA-Responder des Zertifikats", "Petición OCSP RFC 6960 al respondedor AIA del certificado"],
    ["http:// is added if no scheme is given. Localhost and private networks are rejected.", "Ha nincs megadva séma, a http:// kerül elé. A localhost és a privát hálózatok elutasítva.", "Ohne Schema wird http:// vorangestellt. Localhost und private Netze werden abgelehnt.", "Si no hay esquema se añade http://. Se rechazan localhost y las redes privadas."],
    ["Domain", "Domain", "Domain", "Dominio"],
    ["Favorite", "Kedvenc", "Favorit", "Favorito"],
    ["JSON input", "JSON bemenet", "JSON-Eingabe", "Entrada JSON"],
    ["Text → Hex", "Szöveg → Hex", "Text → Hex", "Texto → Hex"],
    ["Hex → Text", "Hex → szöveg", "Hex → Text", "Hex → texto"],
    ["Text → Binary", "Szöveg → bináris", "Text → Binär", "Texto → binario"],
    ["Binary → Text", "Bináris → szöveg", "Binär → Text", "Binario → texto"],
    ["Try a signed zone: nic.cz, cloudflare.com, ietf.org", "Próbálj aláírt zónát: nic.cz, cloudflare.com, ietf.org", "Signierte Zone testen: nic.cz, cloudflare.com, ietf.org", "Prueba una zona firmada: nic.cz, cloudflare.com, ietf.org"],

    /* ---------------------------------------------- shared field headings */
    ["Flags", "Jelzők", "Flags", "Indicadores"],
    ["Hostname", "Hosztnév", "Hostname", "Nombre de host"],
    ["Hostname (optional)", "Hosztnév (opcionális)", "Hostname (optional)", "Nombre de host (opcional)"],
    ["Name", "Név", "Name", "Nombre"],
    ["Resolver", "Felhozó", "Resolver", "Resolvedor"],
    ["Latency samples", "Válaszidő-minták", "Latenz-Messwerte", "Muestras de latencia"],
    ["Website Intelligence", "Weboldal-intelligencia", "Website-Intelligence", "Inteligencia web"],
    ["XML input", "XML bemenet", "XML-Eingabe", "Entrada XML"],
    ["YAML input", "YAML bemenet", "YAML-Eingabe", "Entrada YAML"],
    ["◈ MAC address tools", "◈ MAC-cím eszközök", "◈ MAC-Adress-Werkzeuge", "◈ Herramientas de direcciones MAC"],
    ["Map © OpenStreetMap contributors · location precision depends on the IP provider.", "Térkép © OpenStreetMap közreműködők · a hely pontossága az IP-szolgáltatótól függ.", "Karte © OpenStreetMap-Mitwirkende · die Genauigkeit hängt vom IP-Anbieter ab.", "Mapa © colaboradores de OpenStreetMap · la precisión depende del proveedor de IP."],
    ["Run the all-in-one check to place the approximate location on the map.", "Futtasd az egyben-ellenőrzést, hogy a hozzávetőleges hely felkerüljön a térképre.", "Starte die All-in-one-Prüfung, um den ungefähren Standort auf der Karte zu sehen.", "Ejecuta la comprobación todo-en-uno para situar la ubicación aproximada en el mapa."],
    ["Run the all-in-one check before exporting.", "Az exportálás előtt futtasd az egyben-ellenőrzést.", "Vor dem Export die All-in-one-Prüfung starten.", "Ejecuta la comprobación todo-en-uno antes de exportar."],

    /* ----------------------------------- tool page eyebrows (upper case) */
    ["TOOL", "ESZKÖZ", "WERKZEUG", "HERRAMIENTA"],
    ["IP TOOLS", "IP-ESZKÖZÖK", "IP-WERKZEUGE", "HERRAMIENTAS IP"],
    ["DNS & NETWORK", "DNS ÉS HÁLÓZAT", "DNS & NETZWERK", "DNS Y RED"],
    ["WEB & SECURITY", "WEB ÉS BIZTONSÁG", "WEB & SICHERHEIT", "WEB Y SEGURIDAD"],
    ["MAC ADDRESS TOOLS", "MAC-CÍM ESZKÖZÖK", "MAC-ADRESS-WERKZEUGE", "HERRAMIENTAS DE DIRECCIONES MAC"],
    ["ADVANCED DNS TOOLS", "FEJLETT DNS-ESZKÖZÖK", "ERWEITERTE DNS-WERKZEUGE", "HERRAMIENTAS DNS AVANZADAS"],
    ["ADVANCED DEVELOPER UTILITIES", "FEJLETT FEJLESZTŐI ESZKÖZÖK", "ERWEITERTE ENTWICKLER-WERKZEUGE", "UTILIDADES AVANZADAS DE DESARROLLO"],
    ["ADVANCED IP & ROUTING", "FEJLETT IP ÉS ÚTVONALAZÁS", "ERWEITERTE IP- & ROUTING-TOOLS", "IP Y ENRUTAMIENTO AVANZADOS"],
    ["ADVANCED WEBSITE ANALYZER", "FEJLETT WEBOLDAL-ELEMZŐ", "ERWEITERTER WEBSITE-ANALYSATOR", "ANALIZADOR WEB AVANZADO"],
    ["NETWORK MONITORING", "HÁLÓZATI MONITOROZÁS", "NETZWERKÜBERWACHUNG", "MONITORIZACIÓN DE RED"],
    ["SSL & CERTIFICATE INTELLIGENCE", "SSL- ÉS TANÚSÍTVÁNY-ELEMZÉS", "SSL- & ZERTIFIKATS-INTELLIGENZ", "SSL E INTELIGENCIA DE CERTIFICADOS"],

    /* platform pages, script library and generated widgets */
    ["Standalone Python and PowerShell utilities. No installers or hidden background processes.", "Önálló Python- és PowerShell-segédprogramok. Nincs telepítő, nincs rejtett háttérfolyamat.", "Eigenständige Python- und PowerShell-Werkzeuge. Keine Installer, keine versteckten Hintergrundprozesse.", "Utilidades independientes en Python y PowerShell. Sin instaladores ni procesos ocultos."],
    ["NETFORGE All-in-One CLI (Python 3.13 & PowerShell)", "NETFORGE All-in-One CLI (Python 3.13 és PowerShell)", "NETFORGE All-in-One CLI (Python 3.13 & PowerShell)", "NETFORGE All-in-One CLI (Python 3.13 y PowerShell)"],
    ["Complete terminal-based network & OSINT suite with all tools in one interactive menu.", "Teljes terminálalapú hálózati és OSINT-csomag minden eszközzel egy interaktív menüben.", "Komplette terminalbasierte Netzwerk- & OSINT-Suite mit allen Werkzeugen in einem interaktiven Menü.", "Suite completa de red y OSINT en terminal con todas las herramientas en un menú interactivo."],
    ["Standard library", "Standard könyvtár", "Standardbibliothek", "Biblioteca estándar"],
    ["Windows built in", "Windowsba épített", "In Windows integriert", "Integrado en Windows"],
    ["Ready.", "Kész.", "Bereit.", "Listo."],
    ["Enter any public URL above and click", "Adj meg fent egy nyilvános URL-t, majd kattints", "Gib oben eine öffentliche URL ein und klicke auf", "Introduce arriba una URL pública y pulsa"],
    ["to run a full Website Intelligence audit.", "a teljes weboldal-elemzés futtatásához.", "um eine vollständige Website-Analyse zu starten.", "para ejecutar un análisis completo del sitio."],
    ["No monitors.", "Nincs figyelő.", "Keine Monitore.", "Sin monitores."],
    ["Create one", "Hozz létre egyet", "Einen erstellen", "Crea uno"],
    ["to track uptime and certificates.", "a rendelkezésre állás és a tanúsítványok követéséhez.", "um Verfügbarkeit und Zertifikate zu verfolgen.", "para seguir la disponibilidad y los certificados."],
    ["No checks recorded yet. Run any tool and it appears here.", "Még nincs rögzített ellenőrzés. Futtass bármely eszközt, és itt megjelenik.", "Noch keine Prüfungen aufgezeichnet. Führe ein Werkzeug aus, es erscheint dann hier.", "Aún no hay comprobaciones registradas. Ejecuta cualquier herramienta y aparecerá aquí."],
    ["OPTIONAL", "OPCIONÁLIS", "OPTIONAL", "OPCIONAL"],
    ["INTELLIGENCE", "WEBOLDAL-ELEMZÉS", "WEBSITE-ANALYSE", "ANÁLISIS WEB"],

    /* Global Network Test */
    ["NETFORGE / GLOBAL MEASUREMENT", "NETFORGE / GLOBÁLIS MÉRÉS", "NETFORGE / GLOBALE MESSUNG", "NETFORGE / MEDICIÓN GLOBAL"],
    ["MEASUREMENT", "MÉRÉS", "MESSUNG", "MEDICIÓN"],
    ["Target host, IP or URL", "Cél hoszt, IP vagy URL", "Zielhost, IP oder URL", "Host, IP o URL de destino"],
    ["Test", "Teszt", "Test", "Prueba"],
    ["HTTP request", "HTTP-kérés", "HTTP-Anfrage", "Solicitud HTTP"],
    ["DNS query", "DNS-lekérdezés", "DNS-Abfrage", "Consulta DNS"],
    ["TCP traceroute", "TCP traceroute", "TCP-Traceroute", "Traceroute TCP"],
    ["ICMP ping", "ICMP ping", "ICMP-Ping", "Ping ICMP"],
    ["Locations", "Helyszínek", "Standorte", "Ubicaciones"],
    ["DNS record type (DNS test)", "DNS-rekordtípus (DNS-teszt)", "DNS-Recordtyp (DNS-Test)", "Tipo de registro DNS (prueba DNS)"],
    ["Run global measurement →", "Globális mérés indítása →", "Globale Messung starten →", "Iniciar medición global →"],

    /* Topology */
    ["NETFORGE / ROUTING GRAPH", "NETFORGE / ÚTVONALGRÁF", "NETFORGE / ROUTING-GRAF", "NETFORGE / GRAFO DE ENRUTAMIENTO"],
    ["ASN GRAPH", "ASN-GRÁF", "ASN-GRAF", "GRAFO ASN"],
    ["RIPESTAT ASN-NEIGHBOURS", "RIPESTAT ASN-SZOMSZÉDOK", "RIPESTAT ASN-NACHBARN", "RIPESTAT VECINOS ASN"],
    ["Origin ASN", "Eredeti ASN", "Ursprungs-ASN", "ASN de origen"],
    ["Build topology →", "Topológia építése →", "Topologie aufbauen →", "Construir topología →"],
    ["SELECTED NETWORK", "KIVÁLASZTOTT HÁLÓZAT", "AUSGEWÄHLTES NETZ", "RED SELECCIONADA"],

    /* Audit */
    ["NETFORGE / COMPREHENSIVE AUDIT", "NETFORGE / ÁTFOGÓ AUDIT", "NETFORGE / UMFASSENDER AUDIT", "NETFORGE / AUDITORÍA COMPLETA"],
    ["AUDIT TARGET", "AUDIT CÉLPONT", "AUDIT-ZIEL", "OBJETIVO DE AUDITORÍA"],
    ["REAL MEASUREMENTS ONLY", "CSAK VALÓDI MÉRÉSEK", "NUR ECHTE MESSUNGEN", "SOLO MEDICIONES REALES"],
    ["Include CT issuance history", "CT-kibocsátási előzmények bevonása", "CT-Ausstellungshistorie einbeziehen", "Incluir historial de emisión CT"],
    ["Yes (slower)", "Igen (lassabb)", "Ja (langsamer)", "Sí (más lento)"],
    ["Run full audit →", "Teljes audit indítása →", "Vollständigen Audit starten →", "Ejecutar auditoría completa →"],
    ["Run an audit to generate a report. Exports become available afterwards.", "Futtass auditot a jelentés elkészítéséhez. Az exportálás utána válik elérhetővé.", "Starte einen Audit, um einen Bericht zu erstellen. Exporte werden danach verfügbar.", "Ejecuta una auditoría para generar un informe. Las exportaciones estarán disponibles después."],

    /* API playground */
    ["NETFORGE / HTTP CLIENT", "NETFORGE / HTTP-KLIENS", "NETFORGE / HTTP-CLIENT", "NETFORGE / CLIENTE HTTP"],
    ["REQUEST", "KÉRÉS", "ANFRAGE", "SOLICITUD"],
    ["SERVER-SIDE · SSRF PROTECTED", "SZERVEROLDALI · SSRF-VÉDETT", "SERVerseitig · SSRF-GESCHÜTZT", "LADO DEL SERVIDOR · PROTEGIDO CONTRA SSRF"],
    ["Method", "Metódus", "Methode", "Método"],
    ["Headers (one per line, or JSON)", "Fejlécek (soronként egy, vagy JSON)", "Header (einer pro Zeile oder JSON)", "Cabeceras (una por línea o JSON)"],
    ["Request body (JSON or text)", "Kéréstörzs (JSON vagy szöveg)", "Anfragetext (JSON oder Text)", "Cuerpo de la solicitud (JSON o texto)"],
    ["Send request →", "Kérés küldése →", "Anfrage senden →", "Enviar solicitud →"],
    ["RESPONSE", "VÁLASZ", "ANTWORT", "RESPUESTA"],
    ["HISTORY", "ELŐZMÉNYEK", "VERLAUF", "HISTORIAL"],
    ["No requests yet.", "Még nincs kérés.", "Noch keine Anfragen.", "Aún no hay solicitudes."],

    /* batch lookup */
    ["NETFORGE / BATCH", "NETFORGE / KÖTEGELT LEKÉRDEZÉS", "NETFORGE / STAPELABFRAGE", "NETFORGE / CONSULTA POR LOTES"],
    ["AUTOMATIC", "AUTOMATIKUS", "AUTOMATISCH", "AUTOMÁTICO"],
    ["Results populate as each target completes.", "Az eredmények célpontonként jelennek meg, ahogy elkészülnek.", "Ergebnisse erscheinen, sobald ein Ziel fertig ist.", "Los resultados aparecen a medida que termina cada destino."],
    ["Enter targets and run.", "Adj meg célpontokat, és indítsd el.", "Ziele eingeben und starten.", "Introduce destinos y ejecuta."],

    /* long explanatory sentences */
    ["Python uses standard libraries (Python 3.13 ready). PowerShell uses Windows built-in commands.", "A Python a standard könyvtárakat használja (Python 3.13-kompatibilis). A PowerShell a Windows beépített parancsaira épül.", "Python nutzt die Standardbibliothek (Python 3.13-fähig). PowerShell nutzt die in Windows integrierten Befehle.", "Python usa la biblioteca estándar (compatible con Python 3.13). PowerShell usa los comandos integrados de Windows."],
    ["No monitors yet. Add a target above — checks run from this browser while the page is open and are stored locally.", "Még nincs figyelő. Adj hozzá célpontot fent — az ellenőrzések ebből a böngészőből futnak, amíg az oldal nyitva van, és helyben tárolódnak.", "Noch keine Monitore. Füge oben ein Ziel hinzu — die Prüfungen laufen in diesem Browser, solange die Seite offen ist, und werden lokal gespeichert.", "Aún no hay monitores. Añade un destino arriba: las comprobaciones se ejecutan en este navegador mientras la página esté abierta y se guardan localmente."],
    ["Comma-separated countries, cities or regions. Globalping matches probe locations by name; max 8.", "Vesszővel elválasztott országok, városok vagy régiók. A Globalping név alapján párosítja a mérési pontokat; legfeljebb 8.", "Kommagetrennte Länder, Städte oder Regionen. Globalping ordnet Messpunkte nach Namen zu; maximal 8.", "Países, ciudades o regiones separados por comas. Globalping asigna las ubicaciones de las sondas por nombre; máximo 8."],
    ["Measurements run on Globalping's global probe network. The free public quota is limited; NETFORGE sets GLOBALPING_TOKEN server-side if configured.", "A mérések a Globalping globális mérési pontjain futnak. Az ingyenes nyilvános kvóta korlátozott; a NETFORGE a GLOBALPING_TOKEN-t szerveroldalon állítja be, ha van ilyen.", "Messungen laufen im globalen Messpunktnetz von Globalping. Das kostenlose öffentliche Kontingent ist begrenzt; NETFORGE setzt GLOBALPING_TOKEN serverseitig, falls konfiguriert.", "Las mediciones se ejecutan en la red global de sondas de Globalping. La cuota pública gratuita es limitada; NETFORGE configura GLOBALPING_TOKEN en el servidor si está definido."],
    ["Choose a target and locations, then run a measurement. Results appear on the map and in the table.", "Válassz célpontot és helyszíneket, majd indíts mérést. Az eredmények a térképen és a táblázatban jelennek meg.", "Wähle ein Ziel und Standorte und starte dann eine Messung. Ergebnisse erscheinen auf der Karte und in der Tabelle.", "Elige un destino y ubicaciones y ejecuta una medición. Los resultados aparecen en el mapa y en la tabla."],
    ["Enter an ASN to load its observed relationships. The graph shows the strongest neighbours returned by BGP path analysis.", "Adj meg egy ASN-t a megfigyelt kapcsolatok betöltéséhez. A gráf a BGP-útvonalelemzés legerősebb szomszédait mutatja.", "Gib eine ASN ein, um die beobachteten Beziehungen zu laden. Der Graf zeigt die stärksten Nachbarn aus der BGP-Pfadanalyse.", "Introduce un ASN para cargar sus relaciones observadas. El grafo muestra los vecinos más fuertes del análisis de rutas BGP."],
    ["Collects DNS records, DNSSEC status, TLS chain and versions, HTTP headers, security posture, compression, protocol support, metadata and redirects. Nothing is simulated.", "DNS-rekordokat, DNSSEC-státuszt, TLS-láncot és verziókat, HTTP-fejléceket, biztonsági állapotot, tömörítést, protokolltámogatást, metaadatokat és átirányításokat gyűjt. Semmi nem szimulált.", "Sammelt DNS-Einträge, DNSSEC-Status, TLS-Kette und -Versionen, HTTP-Header, Sicherheitslage, Kompression, Protokollunterstützung, Metadaten und Weiterleitungen. Nichts ist simuliert.", "Recopila registros DNS, estado DNSSEC, cadena y versiones TLS, cabeceras HTTP, postura de seguridad, compresión, soporte de protocolos, metadatos y redirecciones. Nada está simulado."],
    ["Host, Content-Length, Connection and proxy headers are stripped. Credentials typed here are sent to the target through the NETFORGE server — never embed production secrets in a shared request.", "A Host, Content-Length, Connection és proxy fejléceket eltávolítjuk. Az itt beírt hitelesítő adatok a NETFORGE szerveren keresztül jutnak el a célhoz — soha ne tegyél éles titkot megosztott kérésbe.", "Host-, Content-Length-, Connection- und Proxy-Header werden entfernt. Hier eingegebene Anmeldedaten gehen über den NETFORGE-Server an das Ziel — niemals Produktionsgeheimnisse in eine geteilte Anfrage einbetten.", "Se eliminan las cabeceras Host, Content-Length, Connection y de proxy. Las credenciales escritas aquí se envían al destino a través del servidor NETFORGE — nunca incluyas secretos de producción en una solicitud compartida."],
    ["Send a request to see the status, timing, headers and body. Private and reserved destinations are rejected before any connection is made.", "Küldj kérést a státusz, az időzítés, a fejlécek és a törzs megtekintéséhez. A privát és fenntartott célokat a kapcsolódás előtt elutasítjuk.", "Sende eine Anfrage, um Status, Zeitmessung, Header und Body zu sehen. Private und reservierte Ziele werden vor dem Verbindungsaufbau abgelehnt.", "Envía una solicitud para ver el estado, los tiempos, las cabeceras y el cuerpo. Los destinos privados y reservados se rechazan antes de conectar."],

    /* script library */
    ["Standalone Python utilities. No installers or hidden background processes.", "Önálló Python-segédprogramok. Nincs telepítő, nincs rejtett háttérfolyamat.", "Eigenständige Python-Werkzeuge. Keine Installer, keine versteckten Hintergrundprozesse.", "Utilidades independientes en Python. Sin instaladores ni procesos ocultos."],
    ["Python standard library only (Python 3.13 ready). Every request goes to a named public service or to the target you supply.", "Csak Python standard könyvtár (Python 3.13-kompatibilis). Minden kérés egy megnevezett nyilvános szolgáltatáshoz vagy az általad megadott célhoz megy.", "Nur Python-Standardbibliothek (Python 3.13-fähig). Jede Anfrage geht an einen genannten öffentlichen Dienst oder an das von dir angegebene Ziel.", "Solo biblioteca estándar de Python (compatible con Python 3.13). Cada solicitud va a un servicio público indicado o al destino que indiques."],
    ["COMPLETE LOCAL WEBSITE", "TELJES HELYI WEBOLDAL", "KOMPLETTE LOKALE WEBSEITE", "SITIO LOCAL COMPLETO"],
    ["ONE FILE · STANDARD LIBRARY", "EGY FÁJL · STANDARD KÖNYVTÁR", "EINE DATEI · STANDARDBIBLIOTHEK", "UN ARCHIVO · BIBLIOTECA ESTÁNDAR"],
    ["NETFORGE for Python", "NETFORGE Pythonhoz", "NETFORGE für Python", "NETFORGE para Python"],
    ["One self-contained Python file. Run it to start the full website on localhost, with every browser tool and local ICMP ping.", "Egy önálló Python-fájl. Futtatva elindítja a teljes weboldalt a localhoston, minden böngészős eszközzel és helyi ICMP pinggel.", "Eine eigenständige Python-Datei. Ausgeführt startet sie die komplette Website auf localhost – mit allen Browser-Werkzeugen und lokalem ICMP-Ping.", "Un archivo Python independiente. Al ejecutarlo inicia el sitio completo en localhost, con todas las herramientas del navegador y ping ICMP local."],
    ["Complete terminal-based network and OSINT suite with all tools in one interactive menu.", "Teljes terminálalapú hálózati és OSINT-csomag minden eszközzel egy interaktív menüben.", "Komplette terminalbasierte Netzwerk- und OSINT-Suite mit allen Werkzeugen in einem interaktiven Menü.", "Suite completa de red y OSINT en terminal con todas las herramientas en un menú interactivo."],

    ["SAVE PDF", "PDF MENTÉSE", "PDF SPEICHERN", "GUARDAR PDF"],
    /*__MORE_ROWS__*/
  ];

  for (const [en, hu, de, es] of ROWS) { nfHu[en] = hu; nfDe[en] = de; nfEs[en] = es; }

  /* ------------------------------------------------- dynamic fragments */

  const DICT = () => (lang() === 'hu' ? nfHu : lang() === 'de' ? nfDe : lang() === 'es' ? nfEs : null);

  /* Counts and other generated strings a plain dictionary cannot hold. */
  const PATTERNS = [
    [/^(\d+) tools$/, { hu: '$1 eszköz', de: '$1 Werkzeuge', es: '$1 herramientas' }],
    [/^(\d+) focused utilities$/, { hu: '$1 fókuszált eszköz', de: '$1 fokussierte Werkzeuge', es: '$1 utilidades centradas' }],
    [/^(\d+) utilities$/, { hu: '$1 eszköz', de: '$1 Werkzeuge', es: '$1 utilidades' }],
    [/^(\d+) entries$/, { hu: '$1 bejegyzés', de: '$1 Einträge', es: '$1 entradas' }],
    [/^(\d+) samples$/, { hu: '$1 minta', de: '$1 Messwerte', es: '$1 muestras' }],
    [/^(\d+) targets$/, { hu: '$1 cél', de: '$1 Ziele', es: '$1 destinos' }],
    [/^(\d+) recorded samples$/, { hu: '$1 rögzített minta', de: '$1 aufgezeichnete Messwerte', es: '$1 muestras registradas' }],
    [/^(\d+) targets · (\d+) recorded samples$/, { hu: '$1 cél · $2 rögzített minta', de: '$1 Ziele · $2 aufgezeichnete Messwerte', es: '$1 destinos · $2 muestras registradas' }],
    [/^(\d+) local monitor\(s\)$/, { hu: '$1 helyi figyelő', de: '$1 lokale Monitore', es: '$1 monitores locales' }],
    [/^(\d+)% uptime$/, { hu: '$1% rendelkezésre állás', de: '$1% Verfügbarkeit', es: '$1% disponibilidad' }],
    [/^(\d+) days cert$/, { hu: '$1 napos tanúsítvány', de: '$1 Tage gültig', es: '$1 días de certificado' }],
    [/^UTILITY INDEX \/ (\d+) RESULTS$/, { hu: 'ESZKÖZJEGYZÉK / $1 TALÁLAT', de: 'WERKZEUGINDEX / $1 TREFFER', es: 'ÍNDICE DE UTILIDADES / $1 RESULTADOS' }],
    [/^every (\d+)m$/, { hu: '$1 percenként', de: 'alle $1 Min.', es: 'cada $1 min' }],
    [/^(https?:\/\/\S+) latency$/, { hu: '$1 válaszidő', de: '$1 Latenz', es: '$1 latencia' }],
    [/^last (.+)$/, { hu: 'utoljára: $1', de: 'zuletzt: $1', es: 'último: $1' }],
    [/^newest (.+)$/, { hu: 'legutóbb: $1', de: 'neueste: $1', es: 'más reciente: $1' }],
    [/^Reading (\S+)…$/, { hu: '$1 beolvasása…', de: 'Lese $1…', es: 'Leyendo $1…' }],
    [/^(\d+) SAVED$/, { hu: '$1 MENTVE', de: '$1 GESPEICHERT', es: '$1 GUARDADOS' }],
    [/^MAX (\d+)$/, { hu: 'MAX. $1', de: 'MAX. $1', es: 'MÁX. $1' }],
  ];

  /* One text value in, one translated value out. Dictionary first, then
     countable patterns, then "prefix · suffix" composites segment by segment. */
  function translateText(text, d, code) {
    if (!d || !text) return text;
    if (d[text] !== undefined) return d[text];
    for (let i = 0; i < PATTERNS.length; i++) {
      const re = PATTERNS[i][0];
      if (re.test(text)) return text.replace(re, PATTERNS[i][1][code] || PATTERNS[i][1].hu);
    }
    for (const sep of [' · ', ' / ']) {
      if (text.indexOf(sep) === -1) continue;
      const parts = text.split(sep);
      let changed = false;
      const out = parts.map((part) => {
        if (d[part] !== undefined) { changed = true; return d[part]; }
        for (let i = 0; i < PATTERNS.length; i++) {
          const re = PATTERNS[i][0];
          if (re.test(part)) { changed = true; return part.replace(re, PATTERNS[i][1][code] || PATTERNS[i][1].hu); }
        }
        return part;
      });
      if (changed) return out.join(sep);
    }
    return text;
  }

  /* Replacement translator: keeps one source value per text node, so a dynamic
     re-render is translated once and never fights with an earlier pass. */
  const STATE = new WeakMap();

  function translateNow() {
    const code = lang();
    const d = DICT();
    if (!document.documentElement) return;
    document.documentElement.lang = code;
    /* English is not a no-op: every node keeps its source value, so switching
       back has to restore the English chrome instead of leaving it translated. */
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.closest('script,style,textarea,pre,code')) continue;
      const current = node.nodeValue;
      const trimmed = current.trim();
      if (!trimmed) continue;
      let entry = STATE.get(node);
      if (!entry) {
        /* language.js already translated this node once and kept its English
           source in nfOriginalText. Without that lookup a page loaded directly
           in HU/DE/ES would record the translated text as the source and could
           never switch back to English. */
        let src = trimmed;
        try { if (typeof nfOriginalText !== 'undefined' && nfOriginalText.has(node)) src = nfOriginalText.get(node) || trimmed; } catch (e) { /* ignore */ }
        entry = { src: src, out: null };
        STATE.set(node, entry);
      } else if (entry.out !== null && current !== entry.out) entry.src = trimmed;
      const next = translateText(entry.src, d, code);
      if (next !== trimmed) node.nodeValue = current.replace(trimmed, next);
      entry.out = node.nodeValue;
    }
    document.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => {
      for (const attr of ['placeholder', 'aria-label', 'title']) {
        if (!el.hasAttribute(attr)) continue;
        const key = 'en' + attr.split('-').map((v) => v[0].toUpperCase() + v.slice(1)).join('');
        if (!el.dataset[key]) el.dataset[key] = el.getAttribute(attr);
        const src = el.dataset[key];
        const next = translateText(src, d, code);
        if (el.getAttribute(attr) !== next) el.setAttribute(attr, next);
      }
    });
    const title = 'NETFORGE — Network Intelligence Workbench';
    document.title = translateText(title, d, code);
  }

  /* Keep the selector honest if the stored value is missing or unknown. */
  function syncSelect() {
    const el = document.getElementById('language-select');
    if (el && el.value !== lang()) el.value = lang();
  }

  /* ------------------------------------------------------ date helpers */

  if (window.NF && NF.fmt && !NF.fmt.date.__i18n) {
    const origAgo = NF.fmt.ago;
    NF.fmt.date = function (v) {
      if (!v) return '—';
      const d = new Date(v);
      if (isNaN(d.getTime())) return String(v);
      const loc = window.nfLocale();
      return d.toLocaleString(loc, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };
    NF.fmt.date.__i18n = true;
    const AGO = {
      hu: { now: 'most', s: ' mp', m: ' perce', h: ' órája', d: ' napja' },
      de: { now: 'gerade eben', s: ' Sek.', m: ' Min.', h: ' Std.', d: ' Tagen' },
      es: { now: 'ahora mismo', s: ' s', m: ' min', h: ' h', d: ' d' },
    };
    NF.fmt.ago = function (v) {
      const code = lang();
      const t = AGO[code];
      if (!t) return origAgo.call(NF.fmt, v);
      const d = new Date(v).getTime();
      if (!v || isNaN(d)) return '—';
      const s = Math.max(0, Math.round((Date.now() - d) / 1000));
      if (s < 60) return s < 10 ? t.now : s + t.s;
      if (s < 3600) return Math.round(s / 60) + t.m;
      if (s < 86400) return Math.round(s / 3600) + t.h;
      return Math.round(s / 86400) + t.d;
    };
  }

  /* --------------------------------------------------- translate once */

  nfTranslate = translateNow;
  nfTranslate.__nfExtra = true;

  /* Re-render on a language change so dates and generated values follow the
     selected language, keeping whatever the user had typed. */
  const select = document.getElementById('language-select');
  if (select && !select.dataset.nfRerender) {
    select.dataset.nfRerender = '1';
    select.addEventListener('change', () => {
      const saved = [];
      document.querySelectorAll('#app input, #app textarea, #app select').forEach((el, i) => {
        if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') return;
        saved.push([i, el.value]);
      });
      if (typeof window.render === 'function') window.render();
      const nodes = document.querySelectorAll('#app input, #app textarea, #app select');
      saved.forEach(([i, v]) => { if (nodes[i] && v) nodes[i].value = v; });
      if (typeof nfTranslate === 'function') nfTranslate();
      syncSelect();
    });
  }

  /* Another tab changed the language: follow it here too. */
  window.addEventListener('storage', (event) => {
    if (event.key !== 'nf-language') return;
    if (typeof window.render === 'function') window.render();
    if (typeof nfTranslate === 'function') nfTranslate();
    syncSelect();
  });

  if (typeof nfTranslate === 'function') nfTranslate();
  syncSelect();
  if (lang() !== 'en' && typeof window.render === 'function') {
    setTimeout(() => { if (typeof window.render === 'function') window.render(); if (typeof nfTranslate === 'function') nfTranslate(); }, 0);
  }
})();
