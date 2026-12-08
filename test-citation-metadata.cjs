const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Run the shipped formatting functions without a browser, network, or PDF read.
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const source = html.slice(html.indexOf('        const VIEWER_URL'), html.lastIndexOf('</script>'));
function formatter() {
    const fields = {};
    function element() {
        return {
            value: '', innerHTML: '', style: {}, dataset: {}, children: [],
            classList: { add() {}, remove() {}, toggle() {} },
            addEventListener(type, fn) { this[type] = fn; },
            appendChild(child) { this.children.push(child); },
            querySelector() { return this.pre ||= element(); },
            focus() {},
            setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
            get textContent() { return this.innerHTML.replace(/<[^>]*>/g, ''); },
            set textContent(text) { this.innerHTML = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
        };
    }
    const document = {
        addEventListener() {},
        getElementById(id) {
            return fields[id] ||= element();
        },
        createElement: element,
        querySelectorAll() { return []; }
    };
    const context = vm.createContext({ document, pdfjsLib: { GlobalWorkerOptions: {} }, setTimeout() {}, clearTimeout() {} });
    vm.runInContext(source, context);
    return { context, fields };
}

const reportedBibliography = 'Ward, W. Reginald, and Richard P. Heitzenrater, eds. Journal and Diaries II (1738–43). The Bicentennial Edition of the Works of John Wesley, vol. 19. Nashville: Abingdon Press, 1990.';

function titleSpan(citation, title) {
    const start = citation.indexOf(title);
    return { citation, start, end: start + title.length };
}

function selectTitle(c, fields, title, start = fields.citation.value.indexOf(title)) {
    fields.citation.setSelectionRange(start, start + title.length);
    c.useSelectedCitationTitle();
}

test('complete editor names, dated title, and series volume survive all citation formats', () => {
    const { context: c } = formatter();
    assert.equal(c.normalizeBibliographyCitation(reportedBibliography), reportedBibliography);
    const parts = c.parseBibliographyCitation(reportedBibliography);
    assert.equal(parts.authorText, 'Ward, W. Reginald, and Richard P. Heitzenrater, eds');
    assert.equal(parts.titleText, 'Journal and Diaries II (1738–43)');
    const variants = c.buildCitationVariantsFromBibliography(reportedBibliography);
    assert.equal(variants.footnote, 'W. Reginald Ward and Richard P. Heitzenrater, eds., Journal and Diaries II (1738–43), The Bicentennial Edition of the Works of John Wesley, vol. 19 (Nashville: Abingdon Press, 1990).');
    assert.equal(variants.short, 'Ward, W. Reginald, and Richard P. Heitzenrater, eds. Journal and Diaries II (1738–43), vol. 19');
    assert.match(c.formatCitationHtml(reportedBibliography, titleSpan(reportedBibliography, 'Journal and Diaries II (1738–43)')), /<em>Journal and Diaries II \(1738–43\)<\/em>/);
});

test('edited-book title, subtitle and both editors survive all three display lines', () => {
    // Reviewer transcription from God Who Creates PDF 3–4, not fresh AI output.
    const { context: c } = formatter();
    const citation = 'Brown, William P., and S. Dean McBride Jr., eds. God Who Creates: Essays in Honor of W. Sibley Towner. Grand Rapids: William B. Eerdmans Publishing Company, 2000.';
    const bibliography = c.normalizeBibliographyCitation(citation);
    const { footnote, short } = c.buildCitationVariantsFromBibliography(bibliography);
    for (const display of [bibliography, footnote, short]) {
        assert.match(display, /God Who Creates: Essays in Honor of W\. Sibley Towner/);
        assert.match(display, /Brown/);
        assert.match(display, /S\. Dean McBride Jr/);
        assert.doesNotMatch(display, /BBovx|1989|Edited by\./);
    }
    assert.match(footnote, /^William P\. Brown and S\. Dean McBride Jr\., eds\.,/);
});

test('commentary author remains the author without an invented volume or translator role', () => {
    const { context: c } = formatter();
    // Visible title-page words supplied by the user, not a fresh model reading.
    const citation = 'Moore, Carey A. Esther. The Anchor Bible.';
    assert.equal(c.normalizeBibliographyCitation(citation), citation);
    const variants = c.buildCitationVariantsFromBibliography(citation);
    assert.equal(variants.footnote, 'Carey A. Moore, Esther, The Anchor Bible.');
    assert.equal(variants.short, 'Moore, Carey A. Esther');
});

test('composite scholarly responsibilities are neither translator-only nor discarded', () => {
    const { context: c } = formatter();
    for (const credit of ['Introduction, translation, and notes by Carey A. Moore', 'Translation and commentary by Carey A. Moore', 'Translated and edited by Carey A. Moore', 'Translation and commentary']) {
        const citation = `Moore, Carey A. Esther. ${credit}. The Anchor Bible.`;
        assert.equal(c.normalizeBibliographyCitation(citation), citation);
        const variants = c.buildCitationVariantsFromBibliography(citation);
        assert.ok(variants.footnote.includes(credit), variants.footnote);
        assert.equal(variants.short, 'Moore, Carey A. Esther');
        assert.doesNotMatch(variants.footnote, /\btrans\./);
    }
    const titleFirst = 'Esther. Introduction, translation, and notes by Carey A. Moore. Garden City: Doubleday, 1971.';
    assert.equal(c.normalizeBibliographyCitation(titleFirst), titleFirst);
    assert.equal(c.parseBibliographyCitation(titleFirst).authorText, '');
});

test('responsibilities without by or par preserve proper names, initials and compound surnames', () => {
    const { context: c } = formatter();
    for (const credit of ['Volume editor S. Dean McBride Jr.', 'Introduction: Jean-Pierre van den Berg', 'Notes: María del Carmen García-López']) {
        assert.equal(c.normalizeResponsibilityStatement(credit), credit);
        const parts = { contributor: 'Smith, Ada', title: 'Collected Texts', responsibilityStatement: credit,
            edition: '', series: '', seriesNumber: '', city: 'London', publisher: 'Example Press', year: '2000' };
        const before = JSON.stringify(parts);
        assert.ok(c.buildCitationVariantsFromParts(parts).footnote.includes(credit));
        assert.equal(JSON.stringify(parts), before);
    }
});

test('explicit commentary and compound contributor roles retain their meaning', () => {
    const { context: c } = formatter();
    for (const [role, expected] of [['commentator', 'comm.'], ['translator and commentator', 'trans. and comm.'], ['commentator and translator', 'comm. and trans.'], ['trans. and comm.', 'trans. and comm.']]) {
        const citation = `Smith, J. Alex, ${role}. A Commentary. London: Example Press, 2000.`;
        const bibliography = c.normalizeBibliographyCitation(citation);
        const variants = c.buildCitationVariantsFromBibliography(bibliography);
        for (const display of [bibliography, variants.footnote, variants.short]) {
            assert.ok(display.includes(expected), display);
            assert.ok(display.includes('J. Alex'), display);
            assert.ok(display.includes('A Commentary'), display);
        }
    }
});

test('genuine translations and edition responsibilities survive without role inference', () => {
    const { context: c } = formatter();
    const controls = [
        ['Rice, Howard. The Pastor as Spiritual Guide. Translated by Choi Dae-hyung. Seoul: Example Press, 2000.', 'Translated by Choi Dae-hyung', 'trans. Choi Dae-hyung'],
        ['Bonaventure. Itinéraire de l’esprit jusqu’en Dieu. Introduction, notes et glossaire par Laure Solignac, traduction par André Ménard. Paris: Vrin, 2019.', 'Introduction, notes et glossaire par Laure Solignac, traduction par André Ménard', 'traduction par André Ménard'],
        ['Wesley, John. Journal and Diaries II (1738–43). Edited by W. Reginald Ward and Richard P. Heitzenrater. Nashville: Abingdon Press, 1990.', 'Edited by W. Reginald Ward and Richard P. Heitzenrater', 'ed. W. Reginald Ward and Richard P. Heitzenrater'],
    ];
    for (const [citation, bibliographyCredit, footnoteCredit] of controls) {
        assert.ok(c.normalizeBibliographyCitation(citation).includes(bibliographyCredit));
        assert.ok(c.buildCitationVariantsFromBibliography(citation).footnote.includes(footnoteCredit));
    }
    const titleFirst = 'Confessions. Translated by Alex Smith. London: Example Press, 2000.';
    assert.match(c.parseBibliographyCitation(titleFirst).authorText, /Alex Smith, trans\./);
    assert.match(c.buildCitationVariantsFromBibliography(titleFirst).footnote, /Alex Smith, trans\./);
});

test('a familiar title cannot override an explicit editor or supply a missing role', () => {
    const { context: c } = formatter();
    for (const role of ['', ', ed.', ', trans.']) {
        const citation = `Matt, Daniel C.${role} The Zohar. Pritzker Edition. Stanford: Stanford University Press, 2011.`;
        const displays = [c.normalizeBibliographyCitation(citation), ...Object.values(c.buildCitationVariantsFromBibliography(citation))];
        for (const display of displays) {
            if (role) assert.ok(display.includes(role.slice(2)), display);
            if (role !== ', trans.') assert.doesNotMatch(display, /\btrans\./);
        }
    }
});

test('explicit contributor roles keep complete names together before the title', () => {
    const { context: c } = formatter();
    for (const author of ['Ward, W. Reginald, ed', 'Smith, J. Paul, trans', 'Smith, J. Paul, and Mary Jones, eds', 'Smith, J. Paul, comp']) {
        const bibliography = `${author}. Collected Letters (1848). London: Example Press, 1990.`;
        const parts = c.parseBibliographyCitation(bibliography);
        assert.equal(parts.authorText, author);
        assert.equal(parts.titleText, 'Collected Letters (1848)');
        for (const variant of [c.normalizeBibliographyCitation(bibliography), ...Object.values(c.buildCitationVariantsFromBibliography(bibliography))]) {
            assert.ok(variant.includes('Collected Letters (1848)'), variant);
        }
    }
});

test('authors ending in initials keep the existing boundary handling', () => {
    const { context: c } = formatter();
    for (const author of ['Smith, J.', 'Lewis, C. S.', 'Robinson, Haddon W.']) {
        for (const title of ['The History of Reading', 'Miracles']) {
            const bibliography = `${author} ${title}. London: Example Press, 1990.`;
            const parts = c.parseBibliographyCitation(bibliography);
            assert.equal(parts.authorText, author);
            assert.equal(parts.titleText, title);
            assert.ok(c.buildCitationVariantsFromBibliography(bibliography).short.includes(title));
        }
    }
});

test('titles followed by publication details are not absorbed into authors ending in initials', () => {
    const { context: c } = formatter();
    for (const author of ['Smith, J.', 'Smith, John R.']) {
        for (const title of ['Faith, Hope, and Love', 'Reading, Writing, and Learning', 'Miracles']) {
            for (const details of ['', 'Vol. 2. ', '2nd ed. ', 'Example Library 3. ', 'Studies in Theology 3. ']) {
                const bibliography = `${author} ${title}. ${details}London: Example Press, 1990.`;
                const parts = c.parseBibliographyCitation(bibliography);
                assert.equal(parts.authorText, author);
                assert.equal(parts.titleText, title);
                assert.equal(c.normalizeBibliographyCitation(bibliography), bibliography);
                const variants = c.buildCitationVariantsFromBibliography(bibliography);
                assert.ok(variants.short.includes(title), variants.short);
                assert.ok(variants.footnote.includes(title), variants.footnote);
            }
        }
    }
});

test('explicit page markers are removed while title years and bracketed publication years remain', () => {
    const { context: c } = formatter();
    assert.equal(c.cleanFrontMatterLine('Collected Letters (1848). London: Example Press, [1990].'), 'Collected Letters (1848). London: Example Press, [1990].');
    assert.equal(c.cleanFrontMatterLine('Collected Letters (Page 4).'), 'Collected Letters.');
    assert.equal(c.cleanFrontMatterLine('Collected Letters [p. 4].'), 'Collected Letters.');
});

test('bibliography edits refresh automatic variants while preserving manual variant edits', () => {
    const { context: c, fields } = formatter();
    c.fillDerivedCitationFields(reportedBibliography);
    const corrected = 'Wesley, John. Journal and Diaries II (1738–43). Vol. 19. Nashville: Abingdon Press, 1990.';
    fields.citation.value = corrected;
    fields.citation.change.call(fields.citation);
    assert.equal(fields.footnoteCitation.value, c.buildCitationVariantsFromBibliography(corrected).footnote);
    assert.equal(fields.shortCitation.value, c.buildCitationVariantsFromBibliography(corrected).short);
    fields.shortCitation.value = 'My edited display line';
    c.fillDerivedCitationFields(reportedBibliography);
    assert.equal(fields.footnoteCitation.value, c.buildCitationVariantsFromBibliography(reportedBibliography).footnote);
    assert.equal(fields.shortCitation.value, 'My edited display line');
    fields.footnoteCitation.value = 'My edited footnote';
    c.fillDerivedCitationFields(corrected);
    assert.equal(fields.footnoteCitation.value, 'My edited footnote');
    assert.equal(fields.shortCitation.value, 'My edited display line');
});

test('metadata fills citations without a chapter-filename control or filename token field', async () => {
    const { context: c, fields } = formatter();
    let reads = 0;
    const notes = [];
    c.showStatus = () => {};
    c.showCitationNote = (message, type) => notes.push({ message, type });
    c.getCitationPageNumbers = () => [1, 2];
    c.extractFrontMatterLines = async () => [];
    c.renderFrontMatterImages = async () => [];
    c.requestHeadingSuggestion = async () => {
        reads++;
        return { heading: reportedBibliography, source: 'ai',
            downloadVolume: { title: 'The Works of John Wesley', designation: 'Volume 19' } };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book-19');
    assert.equal(reads, 1);
    assert.doesNotMatch(html, /downloadPrefix|Multi-volume work label for chapter PDF filenames/);
    assert.equal(fields.downloadPrefix, undefined);
    const chapter = { title: 'Introduction', start: 8, end: 14 };
    assert.equal(JSON.stringify(c.chapterSigningRecords([{ ...chapter, filename: 'Old filename.pdf' }])), JSON.stringify([chapter]));
    assert.equal(fields.citation.value, reportedBibliography);
    assert.equal(fields.footnoteCitation.value, c.buildCitationVariantsFromBibliography(reportedBibliography).footnote);
    assert.equal(fields.shortCitation.value, c.buildCitationVariantsFromBibliography(reportedBibliography).short);
    assert.match(notes.at(-1).message, /page images/);
    assert.equal(notes.at(-1).type, 'success');
    assert.match(html, /chapters: chapterSigningRecords\(chapters\),\s*download: false/);
});

test('unavailable or non-AI scans cannot silently become text-layer citations', async () => {
    const garbled = 'BBovx, P. Creates. Edited by. S. E., Grand RaPids: o Wm. B. Eerdmans Publishing Co, 1989.';
    for (const response of [
        { source: 'heuristic', heading: garbled },
        { source: 'none', heading: '' },
        { source: 'unavailable', heading: '', note: 'Metadata service unavailable.' },
        { source: 'worker', heading: garbled },
        { heading: garbled },
        { source: 'ai', heading: '' }
    ]) {
        const { context: c, fields } = formatter();
        const notes = [];
        c.showStatus = () => {};
        c.showCitationNote = (message, type) => notes.push({ message, type });
        c.getCitationPageNumbers = () => [1];
        c.extractFrontMatterLines = async () => [{ text: garbled, pageNumber: 1, fontSize: 24 }];
        c.renderFrontMatterImages = async () => [];
        c.requestHeadingSuggestion = async () => response;
        const citation = await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'source-book');
        assert.equal(citation, 'Citation needed', JSON.stringify(response));
        assert.equal(fields.citation.value, citation);
        assert.equal(fields.citationPreview.textContent, citation);
        assert.equal(notes.at(-1).type, 'error');
        assert.match(notes.at(-1).message, /Chapter links will still be generated/);
        assert.match(notes.at(-1).message, /enter or correct the citation fields/);
        const parts = c.splitIntoParts(citation, [{ title: 'Chapter', start: 1, end: 2 }], [{ token: 'synthetic-token' }]);
        assert.equal(parts.length, 1);
        assert.match(parts[0].html, /synthetic-token/);
        assert.doesNotMatch(parts[0].html, /BBovx/);
    }
});

test('network and Worker errors return an explicit unavailable scan, not guessed metadata', async () => {
    const { context: c } = formatter();
    for (const fetch of [
        async () => { throw new Error('offline'); },
        async () => ({ ok: false, json: async () => ({ error: 'unavailable' }) })
    ]) {
        c.fetch = fetch;
        const result = await c.requestHeadingSuggestion('synthetic-password', [], []);
        assert.equal(result.source, 'unavailable');
        assert.equal(result.heading, '');
        assert.match(result.note, /could not be reached or returned an error/);
    }
});

test('manual bibliography and derived-field edits bypass the scan and remain usable', async () => {
    const { context: c, fields } = formatter();
    c.showCitationNote = () => {};
    c.requestHeadingSuggestion = async () => assert.fail('must not scan over manual metadata');
    fields.citation.value = reportedBibliography;
    c.document.getElementById('footnoteCitation').value = 'My footnote';
    c.document.getElementById('shortCitation').value = 'My short display';
    assert.equal(await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book'), reportedBibliography);
    assert.equal(fields.citation.value, reportedBibliography);
    assert.equal(fields.footnoteCitation.value, 'My footnote');
    assert.equal(fields.shortCitation.value, 'My short display');
});

test('ordinary and lettered volumes use the same CMS abbreviation in every display', () => {
    const { context: c } = formatter();
    for (const [observed, number] of [['8', '8'], ['2A', '2A'], ['6E', '6E'], ['25B', '25B'], ['IV', '4'], ['twenty-one', '21'], ['2A–2B', '2A–2B']]) {
        const supplied = `Smith, Alex. A Commentary. Example Series, volume ${observed}. London: Example Press, 2000.`;
        const bibliography = c.normalizeBibliographyCitation(supplied);
        assert.equal(bibliography, `Smith, Alex. A Commentary. Example Series, vol. ${number}. London: Example Press, 2000.`);
        const { footnote, short } = c.buildCitationVariantsFromBibliography(bibliography);
        assert.equal(footnote, `Alex Smith, A Commentary, Example Series, vol. ${number} (London: Example Press, 2000).`);
        assert.equal(short, `Smith, Alex. A Commentary, vol. ${number}`);
        assert.equal(c.normalizeBibliographyCitation(bibliography), bibliography, 'repeat formatting must be stable');
        assert.equal(c.formatCitationHtml(bibliography, titleSpan(bibliography, 'A Commentary')), `Smith, Alex. <em>A Commentary</em>. Example Series, vol. ${number}. London: Example Press, 2000.`);
        assert.equal(c.normalizeFormalVolumeDetail(`Volume ${observed}`), `Vol. ${number}`);
        assert.equal(c.extractTrailingVolumeMarker(`A Commentary, Volume ${observed}`).marker, `vol. ${number}`);
        assert.equal(c.extractTitleEmbeddedVolumeDetail(`Collected Works: Volume ${observed}, Letters`).marker, `vol. ${number}`);
        assert.equal(c.extractLeadingVolumeTitleDetail(`Volume ${observed}, Letters`).marker, `vol. ${number}`);
    }
});

test('reported lettered volumes stay outside footnote imprint and retain contributor initials', () => {
    const { context: c } = formatter();
    // Supplied citation strings, not a new AI read or bibliographic fact check.
    const entries = [
        ['Propp, William H. C.', 'William H. C. Propp', 'Exodus 19–40: A New Translation with Introduction and Commentary', 'The Anchor Bible', '2A', 'New York: Doubleday, 2006'],
        ['Sasson, Jack M.', 'Jack M. Sasson', 'Judges 13–21: A New Translation with Commentary', 'The Anchor Yale Bible', '6E', 'New Haven: Yale University Press, 2025']
    ];
    for (const [author, noteAuthor, title, series, volume, imprint] of entries) {
        const bibliography = c.normalizeBibliographyCitation(`${author} ${title}. ${series}, volume ${volume}. ${imprint}.`);
        assert.equal(bibliography, `${author} ${title}. ${series}, vol. ${volume}. ${imprint}.`);
        assert.equal(c.buildCitationVariantsFromBibliography(bibliography).footnote, `${noteAuthor}, ${title}, ${series}, vol. ${volume} (${imprint}).`);
    }
});

test('missing volumes stay absent even when a source filename supplies one', () => {
    const { context: c, fields } = formatter();
    const bibliography = 'Moore, Carey A. Esther. The Anchor Bible.';
    fields.dropboxUrl.value = 'https://example.test/Esther-Volume-7A.pdf';
    c.fillDerivedCitationFields(bibliography);
    assert.equal(fields.shortCitation.value, 'Moore, Carey A. Esther');
    assert.equal(fields.footnoteCitation.value, 'Carey A. Moore, Esther, The Anchor Bible.');
    assert.equal(c.normalizeVolumeMarker('Volume and Voice'), '');
    assert.equal(c.formatFormalCitationTitle('Volume and Voice'), 'Volume and Voice');
    assert.equal(c.normalizeFormalVolumeDetail('Volume 2A3'), 'Volume 2A3', 'never truncate an unrecognized designation');
});

test('edition abbreviations retain qualifiers and punctuation in every citation line', () => {
    const { context: c } = formatter();
    for (const [observed, bibEdition, noteEdition] of [
        ['second edition', '2nd ed.', '2nd ed.'],
        ['third edition', '3rd ed.', '3rd ed.'],
        ['20th anniversary edition', '20th anniversary ed.', '20th anniversary ed.'],
        ['revised edition', 'Rev. ed.', 'rev. ed.'],
        ['Expanded edition', 'Expanded ed.', 'expanded ed.'],
        ['Updated edition', 'Updated ed.', 'updated ed.']
    ]) {
        const bibliography = c.normalizeBibliographyCitation(`Smith, Alex. A Book. ${observed}. London: Example Press, 2000.`);
        assert.equal(bibliography, `Smith, Alex. A Book. ${bibEdition} London: Example Press, 2000.`);
        assert.equal(c.normalizeBibliographyCitation(bibliography), bibliography);
        assert.equal(c.buildCitationVariantsFromBibliography(bibliography).footnote, `Alex Smith, A Book, ${noteEdition} (London: Example Press, 2000).`);
        assert.equal(c.buildCitationVariantsFromBibliography(bibliography).short, `Smith, Alex. A Book, ${noteEdition}`);
    }
});

test('edition and optional volume remain separate, without treating titles or printings as editions', () => {
    const { context: c } = formatter();
    for (const volume of ['8', '40B']) {
        const citation = c.normalizeAutoFilledCitation(`Smith, Alex. A Book. Third edition. A Commentary Series, volume ${volume}. London: Example Press, 2000.`);
        assert.equal(c.buildCitationVariantsFromBibliography(citation).short, `Smith, Alex. A Book, 3rd ed., vol. ${volume}`);
    }
    for (const title of ['A Book', 'The Second Edition', 'Edition and Identity']) {
        for (const details of ['', 'Third printing. ', 'Reprinted 2001. ']) {
            const citation = `Smith, Alex. ${title}. ${details}London: Example Press, 2002.`;
            assert.equal(c.buildCitationVariantsFromBibliography(citation).short, `Smith, Alex. ${title}`);
        }
    }
    assert.equal(c.formatShortDisplayTitle('A Book, 2nd ed.', 'Second edition'), 'A Book, 2nd ed.');
    assert.equal(c.formatShortDisplayTitle('The Zohar', 'Pritzker Edition', 'Pritzker Edition'),
        'The Zohar (ספר הזהר), Pritzker Edition');
});

test('scanned edition flows through one request and manual citation changes cannot restore a removed edition', async () => {
    for (const edition of ['Second edition', '2e édition revue', '2. Auflage', '개정판']) {
        const { context: c, fields } = formatter();
        const title = 'Collected Writings: A Subtitle';
        const citation = `Smith, Alex. ${title}. ${edition}. London: Example Press, 2000.`;
        fields.dropboxUrl.value = 'book';
        c.showStatus = () => {};
        c.getCitationPageNumbers = () => [1];
        c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
        let requests = 0;
        c.fetch = async () => {
            requests++;
            return { ok: true, json: async () => ({ source: 'ai', heading: citation, title, edition }) };
        };
        await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
        const formattedEdition = edition === 'Second edition' ? '2nd ed.' : edition;
        assert.equal(requests, 1);
        assert.ok(fields.citation.value.includes(formattedEdition));
        assert.ok(fields.footnoteCitation.value.includes(formattedEdition));
        assert.equal(fields.shortCitation.value, `Smith, Alex. ${title}, ${formattedEdition}`);
        assert.match(fields.citationPreview.innerHTML, /<em>Collected Writings: A Subtitle<\/em>/);
        assert.ok(fields.citationPreview.innerHTML.includes(`</em>. ${formattedEdition}`), 'edition stays outside title italics');
        fields.citation.value = `Smith, Alex. ${title}. London: Example Press, 2000.`;
        fields.citation.change.call(fields.citation);
        assert.equal(fields.shortCitation.value, `Smith, Alex. ${title}`, 'removed observation cannot reappear');
        fields.citation.value = `Smith, Alex. ${title}. Third edition. London: Example Press, 2000.`;
        fields.citation.change.call(fields.citation);
        assert.equal(fields.shortCitation.value, `Smith, Alex. ${title}, 3rd ed.`);
        fields.shortCitation.value = 'My manual edition label';
        c.fillDerivedCitationFields(citation);
        assert.equal(fields.shortCitation.value, 'My manual edition label');
        c.clearCitationAutoFillState();
        assert.equal(vm.runInContext('autoFilledCitation.edition', c), undefined);
    }
});

test('complete compound surnames and historical names survive bibliography, note and HTML', () => {
    const { context: c } = formatter();
    for (const [creator, noteName] of [
        ['García Márquez, Gabriel', 'Gabriel García Márquez'],
        ['García Márquez, G.', 'G. García Márquez'],
        ['Pérez García, María José', 'María José Pérez García'],
        ['García y Vega, Ana', 'Ana García y Vega'],
        ['de la Cruz, Juan', 'Juan de la Cruz'],
        ['Clement of Alexandria', 'Clement of Alexandria'],
        ['St. Augustine of Hippo', 'St. Augustine of Hippo'],
        ['Augustine', 'Augustine'],
        ['Gabriel García Márquez', 'Gabriel García Márquez'],
        ['Clement of Alexandria and Basil of Caesarea', 'Clement of Alexandria and Basil of Caesarea'],
        ['García Márquez, Gabriel, and María Pérez García', 'Gabriel García Márquez and María Pérez García'],
        ['Smith, John, Jr.', 'John Smith Jr.'],
    ]) {
        const citation = `${creator.replace(/\.$/, '')}. Collected Writings. London: Example Press, 2000.`;
        assert.equal(c.normalizeAutoFilledCitation(citation), citation);
        const variants = c.buildCitationVariantsFromBibliography(citation);
        assert.ok(variants.footnote.startsWith(noteName + ', Collected Writings'), variants.footnote);
        assert.equal(variants.short, `${creator.replace(/\.$/, '')}. Collected Writings`);
        assert.equal(c.formatCitationHtml(citation).replace(/<\/?em>/g, ''), citation);
    }
});

test('ambiguous multi-author name headings remain intact rather than merging two people', () => {
    const { context: c } = formatter();
    for (const creators of [
        'Clement of Alexandria, Basil of Caesarea, and Augustine',
        'St. Augustine of Hippo, Clement of Alexandria, and Basil of Caesarea',
        'John Smith, Mary Jones, and Jane Doe',
        'John Smith, Mary Jones and Jane Doe',
        'Pérez García, María José, and Ana López',
        'Pérez García, María José, and Ana López, eds.',
    ]) {
        const citation = `${creators.replace(/\.$/, '')}. Collected Writings. London: Example Press, 2000.`;
        assert.equal(c.normalizeAutoFilledCitation(citation), citation);
        assert.equal(c.buildCitationVariantsFromBibliography(citation).footnote,
            `${creators}, Collected Writings (London: Example Press, 2000).`);
        assert.equal(c.formatCitationHtml(citation).replace(/<\/?em>/g, ''), citation);
    }
});

test('bibliography and short display use the observed first surname boundary, not the last word', () => {
    const { context: c } = formatter();
    for (const [name, givenNames, familyName, suffix, expected] of [
        ['Scott J. Hafemann', 'Scott J.', 'Hafemann', '', 'Hafemann, Scott J.'],
        ['Gabriel García Márquez', 'Gabriel', 'García Márquez', '', 'García Márquez, Gabriel'],
        ['María José Pérez García', 'María José', 'Pérez García', '', 'Pérez García, María José'],
        ['Juan de la Cruz', 'Juan', 'de la Cruz', '', 'de la Cruz, Juan'],
    ]) {
        const first = { givenNames, familyName, suffix };
        for (const role of ['', ', ed.', ', trans.', ', comp.', ', comm.']) {
            const creators = `${name}${role}`.replace(/\.$/, '');
            const citation = `${creators}. Collected Writings. London: Example, 2000.`;
            const original = c.buildCitationVariantsFromBibliography(citation);
            const result = c.buildCitationVariantsFromBibliography(citation, first);
            const expectedCreators = `${expected}${role}`.replace(/\.$/, '');
            assert.equal(result.short, `${expectedCreators}. Collected Writings`);
            assert.equal(result.footnote, original.footnote, 'short-line fix must not change footnotes');
            assert.equal(c.formatShortDisplayCreators(expected + role, first), expectedCreators);
            const bibliography = c.normalizeAutoFilledCitation(citation, first);
            assert.equal(bibliography, `${expectedCreators}. Collected Writings. London: Example, 2000.`);
            assert.equal(c.normalizeAutoFilledCitation(bibliography, first), bibliography, 'already inverted names stay intact');
            assert.equal(c.buildCitationVariantsFromBibliography(bibliography, first).footnote, original.footnote);
        }
    }
    const first = { givenNames: 'Scott J.', familyName: 'Hafemann', suffix: '' };
    for (const name of ['John Smith Jr.', 'Smith, John, Jr.']) {
        assert.equal(c.formatShortDisplayCreators(name, { givenNames: 'John', familyName: 'Smith', suffix: 'Jr.' }),
            'Smith, John, Jr');
    }
    assert.equal(c.formatShortDisplayCreators('Scott J. Hafemann and Paul R. House, eds.', first),
        'Hafemann, Scott J., and Paul R. House, eds');
    assert.equal(c.formatShortDisplayCreators('Scott J. Hafemann, Paul R. House, and Mary Jones, eds.', first),
        'Hafemann, Scott J., Paul R. House, and Mary Jones, eds');
    for (const names of ['Clement of Alexandria', 'St. Augustine of Hippo', '박성덕 [Park Sung-deok]',
        'A Library Committee', 'Scott J. Hafemannson', 'Paul R. House']) {
        assert.equal(c.formatShortDisplayCreators(names, first), names);
        const citation = `${names}, ed. Collected Writings. London: Example, 2000.`;
        assert.equal(c.normalizeAutoFilledCitation(citation, first), citation, 'unrelated metadata cannot reorder the bibliography');
    }
    assert.equal(c.formatShortDisplayCreators('Gabriel García Márquez'), 'Gabriel García Márquez', 'no guessed surname boundary');
});

test('observed compound surnames stay whole in bibliography and return to natural order in notes', () => {
    const { context: c } = formatter();
    const first = { givenNames: 'María José', familyName: 'Pérez García', suffix: '' };
    const title = 'Collected Writings: A Subtitle';
    for (const rest of [' and Ana López', ', Ana López, and John Smith', ', Ana López, John Smith, and Mary Jones']) {
        const citation = `María José Pérez García${rest}, eds. ${title}. London: Example, 2000.`;
        const bibliography = c.normalizeAutoFilledCitation(citation, first);
        const invertedCreators = `Pérez García, María José${rest.replace(/^ and /, ', and ')}, eds.`;
        assert.equal(bibliography, `${invertedCreators} ${title}. London: Example, 2000.`);
        const variants = c.buildCitationVariantsFromBibliography(bibliography, first);
        assert.equal(variants.short, `${invertedCreators} ${title}`);
        const noteCreators = rest.includes('Mary Jones') ? 'María José Pérez García et al.' : `María José Pérez García${rest}`;
        assert.equal(variants.footnote, `${noteCreators}, eds., ${title} (London: Example, 2000).`);
    }
    const ambiguous = `Pérez García, María José, and Ana López, eds. ${title}. London: Example, 2000.`;
    assert.equal(c.buildCitationVariantsFromBibliography(ambiguous).footnote,
        `Pérez García, María José, and Ana López, eds., ${title} (London: Example, 2000).`, 'no new guess when name evidence is absent');
});

test('name order and full subtitle flow from one existing scan without overriding manual fields', async () => {
    const { context: c, fields } = formatter();
    const title = 'Central Themes in Biblical Theology: Mapping Unity in Diversity';
    const citation = `Scott J. Hafemann and Paul R. House, eds. ${title}.`;
    fields.dropboxUrl.value = 'book';
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    let requests = 0;
    c.fetch = async () => {
        requests++;
        return { ok: true, json: async () => ({ source: 'ai', heading: citation, title,
            firstContributor: { givenNames: 'Scott J.', familyName: 'Hafemann', suffix: '' } }) };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(requests, 1);
    const bibliography = `Hafemann, Scott J., and Paul R. House, eds. ${title}.`;
    assert.equal(fields.citation.value, bibliography);
    assert.equal(fields.shortCitation.value, `Hafemann, Scott J., and Paul R. House, eds. ${title}`);
    assert.equal(fields.footnoteCitation.value, `Scott J. Hafemann and Paul R. House, eds., ${title}.`);
    assert.equal(fields.citationPreview.innerHTML, `Hafemann, Scott J., and Paul R. House, eds. <em>${title}</em>.`);
    c.generateOutput(bibliography, [{ title: 'Chapter', start: 1, end: 5 }], [{ token: 'synthetic-token' }], 5);
    assert.ok(vm.runInContext('generatedParts[0].html', c).includes(fields.citationPreview.innerHTML));
    fields.citation.value = citation + ' London: Corrected Press, 2000.';
    fields.citation.input();
    fields.citation.change.call(fields.citation);
    assert.equal(fields.citation.value, citation + ' London: Corrected Press, 2000.', 'manual bibliography stays exactly as entered');
    assert.equal(fields.shortCitation.value, `Hafemann, Scott J., and Paul R. House, eds. ${title}`);
    assert.equal(vm.runInContext('autoFilledCitation.value', c), '', 'manual citation cannot be overwritten by a rescan');
    fields.citation.value = `Paul R. House, ed. ${title}.`;
    fields.citation.input();
    fields.citation.change.call(fields.citation);
    assert.equal(fields.shortCitation.value, `Paul R. House, ed. ${title}`, 'old name boundary cannot apply to another first contributor');
    fields.shortCitation.value = 'My manual short line';
    c.fillDerivedCitationFields(citation);
    assert.equal(fields.shortCitation.value, 'My manual short line');
    fields.shortCitation.value = '';
    fields.dropboxUrl.value = 'another-book';
    c.fillDerivedCitationFields(citation);
    assert.equal(fields.shortCitation.value, `Scott J. Hafemann and Paul R. House, eds. ${title}`);
    c.clearCitationAutoFillState();
    assert.equal(vm.runInContext('autoFilledCitation.firstContributor', c), undefined);
});

test('manual correction updates every HTML part and preview without new reads or links', async () => {
    const { context: c, fields } = formatter();
    c.fetch = c.requestHeadingSuggestion = c.pdfjsLib.getDocument = () => assert.fail('no network or PDF read');
    fields.dropboxUrl.value = 'https://www.dropbox.com/example-book';
    fields.citation.value = reportedBibliography;
    const chapters = Array.from({ length: 65 }, (_, i) => ({ title: `Chapter ${i + 1}`, start: i + 1, end: i + 2 }));
    const tokens = chapters.map((_, i) => ({ token: `synthetic-token-${i}` }));
    c.generateOutput(reportedBibliography, chapters, tokens, 100);
    const beforeLinks = vm.runInContext('generatedParts.map(p => p.html.match(/data-dtl-url="[^"]+"/g)).flat().join("|")', c);
    c.fillDerivedCitationFields(reportedBibliography);
    fields.footnoteCitation.value = 'My manually corrected footnote';
    fields.shortCitation.value = 'My manually corrected short line';
    const corrected = 'García Márquez, Gabriel. My manually corrected title. Vol. 2A. Madrid: Example, 2000.';
    fields.citation.value = corrected;
    fields.citation.input.call(fields.citation);
    assert.equal(fields.updateHtmlButton.disabled, false);
    fields.citation.change.call(fields.citation);
    assert.equal(fields.citation.value, corrected);
    selectTitle(c, fields, 'My manually corrected title');
    assert.equal(c.updateGeneratedHtml(), true);
    const parts = vm.runInContext('generatedParts', c);
    assert.equal(parts.length, 3);
    for (const part of parts) {
        assert.ok(part.html.includes('García Márquez, Gabriel. <em>My manually corrected title</em>. Vol. 2A.'));
        assert.doesNotMatch(part.html, /Ward, W\. Reginald/);
    }
    const afterLinks = vm.runInContext('generatedParts.map(p => p.html.match(/data-dtl-url="[^"]+"/g)).flat().join("|")', c);
    assert.equal(afterLinks, beforeLinks);
    assert.equal(fields.previewBox.innerHTML, parts.map(p => p.html).join('\n'));
    assert.equal(fields.footnoteCitation.value, 'My manually corrected footnote');
    assert.equal(fields.shortCitation.value, 'My manually corrected short line');
    assert.equal(fields.updateHtmlButton.disabled, true);
    assert.match(fields.htmlUpdateNote.textContent, /Copy the updated part/);
    assert.equal(await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', fields.dropboxUrl.value), corrected);
    // Copy is safe even if the user overlooks Update HTML.
    let copied;
    c.navigator = { clipboard: { writeText: async text => { copied = text; } } };
    fields.citation.value = 'Clement of Alexandria. Writings. London: Example, 2000.';
    selectTitle(c, fields, 'Writings');
    c.copyPart(0);
    await Promise.resolve();
    assert.ok(copied.includes('Clement of Alexandria. <em>Writings</em>.'));
    assert.doesNotMatch(copied, /García Márquez/);
});

test('empty citations, changed source and new book cannot reuse a stale HTML context', () => {
    const { context: c, fields } = formatter();
    assert.equal(c.updateGeneratedHtml(), false);
    fields.dropboxUrl.value = 'https://www.dropbox.com/first-book';
    fields.citation.value = reportedBibliography;
    c.generateOutput(reportedBibliography, [{ title: 'Chapter', start: 1, end: 5 }], [{ token: 'synthetic-token' }], 5);
    fields.citation.value = '';
    fields.citation.input();
    assert.equal(fields.updateHtmlButton.disabled, true);
    assert.equal(c.updateGeneratedHtml(), false);
    fields.citation.value = 'Corrected citation';
    fields.dropboxUrl.value = 'https://www.dropbox.com/different-book';
    fields.dropboxUrl.input();
    assert.equal(fields.updateHtmlButton.disabled, true);
    assert.equal(c.updateGeneratedHtml(), false);
    assert.match(fields.htmlUpdateNote.textContent, /Dropbox link changed/);
    c.startNextBook();
    assert.equal(vm.runInContext('generatedBook', c), null);
    assert.equal(fields.previewBox.innerHTML, '');
    assert.equal(fields.citationPreview.textContent, 'Your formatted bibliography will appear here.');
    assert.equal(fields.updateHtmlButton.disabled, true);
});

test('HTML styling never rewrites staff text or interprets it as markup', () => {
    const { context: c } = formatter();
    for (const citation of [
        'Augustine. A title with unusual casing! London: Example, 2000',
        'Pérez García, María José. Title. Series, volume 4A. My deliberately edited punctuation',
        '<img src=x onerror=alert(1)> & "Manual citation"',
    ]) {
        assert.equal(c.formatCitationHtml(citation).replace(/<\/?em>/g, ''), c.escapeHtml(citation));
    }
});

test('a manual correction made during scanning wins over the eventual response', async () => {
    const { context: c, fields } = formatter();
    c.showStatus = c.showCitationNote = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    c.requestHeadingSuggestion = async () => {
        fields.citation.value = 'Clement of Alexandria. Collected Writings.';
        return { source: 'ai', heading: reportedBibliography };
    };
    assert.equal(await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book'), fields.citation.value);
    assert.equal(fields.citation.value, 'Clement of Alexandria. Collected Writings.');
});

test('successful scanner warnings reach the citation note as text without another request', async () => {
    const { context: c, fields } = formatter();
    let requests = 0;
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    c.requestHeadingSuggestion = async () => {
        requests++;
        return { source: 'ai', heading: reportedBibliography, note: 'Review name order: <uncertain>' };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(requests, 1);
    assert.equal(fields.citationPreview.innerHTML, c.formatCitationHtml(fields.citation.value));
    assert.match(fields.citationSuggestionNote.innerHTML, /Review name order: &lt;uncertain&gt;/);
    assert.doesNotMatch(fields.citationSuggestionNote.innerHTML, /<uncertain>/);
    // New book resets Copy buttons, but must not rename Update HTML to Copy.
    assert.match(html, /id="updateHtmlButton" class="btn-update-html"/);
});

test('scanned title flows through the existing request into italics without parsing names', async () => {
    const { context: c, fields } = formatter();
    const title = 'God Who Creates: Essays in Honor of W. Sibley Towner';
    const citation = `An ambiguous contributor. ${title}. London: Example, 2000.`;
    fields.dropboxUrl.value = 'book';
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    let requests = 0;
    c.fetch = async () => {
        requests++;
        return { ok: true, json: async () => ({ source: 'ai', heading: citation, title }) };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    const actual = fields.citation.value;
    assert.equal(requests, 1);
    assert.equal(fields.citationPreview.innerHTML, c.formatCitationHtml(actual, c.getCitationTitleRange(actual)));
    assert.match(c.formatCitationHtml(actual, c.getCitationTitleRange(actual)), /<em>God Who Creates: Essays in Honor of W\. Sibley Towner<\/em>/);
    assert.equal(c.formatCitationHtml(actual), c.escapeHtml(actual), 'no explicit title means no heuristic italics');
    for (const bad of ['', null, { title }, 'Missing Title', 'God who creates']) {
        c.setScannedCitationTitle(actual, bad, 'book');
        assert.equal(c.getCitationTitleRange(actual), null);
    }
});

test('a main-title-only scanner field cannot silently italicize an incomplete subtitle span', () => {
    const { context: c, fields } = formatter();
    fields.dropboxUrl.value = 'book';
    for (const [main, subtitle] of [
        ['Central Themes in Biblical Theology', 'Mapping Unity in Diversity'],
        ['God Who Creates', 'Essays in Honor of W. Sibley Towner'],
    ]) {
        const title = `${main}: ${subtitle}`;
        const citation = `An Editor, ed. ${title}. A Publisher Series. London: Example, 2000.`;
        fields.citation.value = citation;
        c.setScannedCitationTitle(citation, main, 'book');
        assert.equal(c.getCitationTitleRange(citation), null);
        assert.doesNotMatch(fields.citationPreview.innerHTML, /<em>/);
        assert.match(fields.citationTitleNote.textContent, /No title selected/);
        c.setScannedCitationTitle(citation, title, 'book');
        assert.equal(fields.citationPreview.innerHTML,
            `An Editor, ed. <em>${title}</em>. A Publisher Series. London: Example, 2000.`);
        // Existing manual correction also includes the subtitle, with no scan.
        selectTitle(c, fields, title);
        assert.equal(citation.slice(c.getCitationTitleRange(citation).start, c.getCitationTitleRange(citation).end), title);
    }
});

test('manual selection resolves repeated text and formatting-only edits refresh all parts and copies', async () => {
    const { context: c, fields } = formatter();
    c.fetch = c.requestHeadingSuggestion = c.pdfjsLib.getDocument = () => assert.fail('no request needed');
    const citation = 'Augustine. Augustine. London: Example, 2000.';
    fields.citation.value = citation;
    fields.dropboxUrl.value = 'book';
    c.setScannedCitationTitle(citation, 'Augustine', 'book');
    assert.equal(c.getCitationTitleRange(citation), null, 'ambiguous repeated text stays plain');
    const chapters = Array.from({ length: 31 }, (_, i) => ({ title: `Chapter ${i + 1}`, start: i + 1, end: i + 2 }));
    c.generateOutput(citation, chapters, chapters.map((_, i) => ({ token: `synthetic-${i}` })), 40);
    const links = vm.runInContext('generatedParts.map(p => p.html.match(/data-dtl-url="[^"]+"/g)).flat().join("|")', c);
    selectTitle(c, fields, 'Augustine', citation.lastIndexOf('Augustine'));
    assert.equal(fields.updateHtmlButton.disabled, false);
    let copied;
    c.navigator = { clipboard: { writeText: async text => { copied = text; } } };
    await c.copyPart(0);
    assert.match(copied, /Augustine\. <em>Augustine<\/em>\./);
    for (const p of vm.runInContext('generatedParts', c)) assert.match(p.html, /Augustine\. <em>Augustine<\/em>\./);
    c.clearCitationTitle();
    assert.equal(fields.updateHtmlButton.disabled, false);
    c.updateGeneratedHtml();
    assert.doesNotMatch(fields.previewBox.innerHTML, /<em>/);
    assert.equal(vm.runInContext('generatedParts.map(p => p.html.match(/data-dtl-url="[^"]+"/g)).flat().join("|")', c), links);
    selectTitle(c, fields, 'Augustine', citation.lastIndexOf('Augustine'));
    c.startNextBook();
    assert.equal(c.getCitationTitleRange(citation, 'book'), null);
});

test('author and imprint edits preserve title; title or boundary edits invalidate rather than guess', () => {
    const { context: c, fields } = formatter();
    fields.dropboxUrl.value = 'book';
    fields.citation.value = 'Alexandria, Clement of. Writings. London: Example, 2000.';
    c.setScannedCitationTitle(fields.citation.value, 'Writings', 'book');
    for (const citation of ['Clement of Alexandria. Writings. London: Example, 2000.', 'Clement of Alexandria. Writings. Paris: Example, 2001.']) {
        fields.citation.value = citation;
        fields.citation.input();
        assert.match(c.formatCitationHtml(citation, c.getCitationTitleRange(citation)), /<em>Writings<\/em>/);
    }
    for (const title of ['New Writings', 'Writings: A Selection', 'Works']) {
        fields.citation.value = 'Clement of Alexandria. Writings. Paris: Example, 2001.';
        c.setScannedCitationTitle(fields.citation.value, 'Writings', 'book');
        fields.citation.value = `Clement of Alexandria. ${title}. Paris: Example, 2001.`;
        fields.citation.input();
        assert.equal(c.getCitationTitleRange(fields.citation.value), null, title);
    }
    selectTitle(c, fields, 'Works');
    fields.dropboxUrl.value = 'different-book';
    assert.equal(c.getCitationTitleRange(fields.citation.value), null);
    assert.equal(fields.citationPreview.textContent, fields.citation.value);
});

test('bibliography preview updates before generating links, with exact title styling and escaped text', () => {
    const { context: c, fields } = formatter();
    c.fetch = c.requestHeadingSuggestion = c.pdfjsLib.getDocument = () => assert.fail('preview makes no request');
    fields.citation.value = 'Clement of Alexandria. Collected Writings. London: Example, 2000.';
    fields.citation.input();
    assert.equal(fields.citationPreview.textContent, fields.citation.value);
    assert.equal(vm.runInContext('generatedBook', c), null);
    selectTitle(c, fields, 'Collected Writings');
    assert.equal(fields.citationPreview.innerHTML, 'Clement of Alexandria. <em>Collected Writings</em>. London: Example, 2000.');
    assert.equal(fields.updateHtmlButton.disabled, true, 'preview does not require generated HTML');
    c.clearCitationTitle();
    assert.equal(fields.citationPreview.innerHTML, fields.citation.value);
    fields.citation.value = 'An Author. <script>Bad & Misread Title</script>.';
    fields.citation.input();
    selectTitle(c, fields, '<script>Bad & Misread Title</script>');
    assert.equal(fields.citationPreview.innerHTML, 'An Author. <em>&lt;script&gt;Bad &amp; Misread Title&lt;/script&gt;</em>.');
    const chapters = [{ title: 'One', start: 1, end: 2 }];
    c.generateOutput(fields.citation.value, chapters, [{ token: 'synthetic' }], 2);
    assert.ok(vm.runInContext('generatedParts[0].html', c).includes(fields.citationPreview.innerHTML));
    fields.citation.value = '';
    fields.citation.input();
    assert.equal(fields.citationPreview.textContent, 'Your formatted bibliography will appear here.');
});

test('manual selection trims edge whitespace and escapes all selected content', () => {
    const { context: c, fields } = formatter();
    fields.citation.value = '  Author. 한국어 [English] & <script>title</script>.  ';
    selectTitle(c, fields, ' 한국어 [English] & <script>title</script>');
    const citation = fields.citation.value.trim();
    assert.equal(c.formatCitationHtml(citation, c.getCitationTitleRange(citation)), 'Author. <em>한국어 [English] &amp; &lt;script&gt;title&lt;/script&gt;</em>.');
    fields.citation.setSelectionRange(0, 0);
    c.useSelectedCitationTitle();
    assert.match(fields.citationTitleNote.textContent, /Highlight the title/);
    assert.ok(c.getCitationTitleRange(citation), 'empty selection does not erase valid title');
});

test('clearing italics while the scanner is in flight remains a manual choice', async () => {
    const { context: c, fields } = formatter();
    fields.dropboxUrl.value = 'book';
    c.showStatus = c.showCitationNote = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    c.requestHeadingSuggestion = async () => {
        c.clearCitationTitle();
        return { source: 'ai', heading: 'Clement of Alexandria. Writings.', title: 'Writings' };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(c.getCitationTitleRange(fields.citation.value), null);
    assert.equal(fields.citationPreview.textContent, fields.citation.value);
});

test('legacy and manual titles retain mixed-case capitals without scanner acronym evidence', () => {
    const { context: c } = formatter();
    for (const title of ['The ASCA National Model', 'A Guide to the LXX', 'Reading the WORD in Context', 'ASCA LXX DNA: On AI']) {
        const citation = `Smith, Ada. ${title}. London: Example Press, 2001.`;
        assert.equal(c.normalizeAutoFilledCitation(citation), citation);
        for (const variant of Object.values(c.buildCitationVariantsFromBibliography(citation))) {
            assert.ok(variant.includes(title), variant);
        }
    }
});

test('reported Horsley imprints remain one publication block in footnotes', () => {
    const { context: c } = formatter();
    const samples = [
        [3, 'Horsley, G. H. R., ed.', 'A Review of the Greek Inscriptions and Papyri Published in 1978',
            'Grand Rapids, Michigan / Cambridge, U. K.', '1983', 'G. H. R. Horsley, ed.'],
        [1, 'Horsley, G. H. R.', 'New Documents Illustrating Early Christianity: A Review of the Greek Inscriptions and Papyri published in 1976',
            'Grand Rapids, Michigan', '1981', 'G. H. R. Horsley'],
        [2, 'Horsley, G. H. R., ed.', 'A Review of the Greek Inscriptions and Papyri Published in 1977',
            'Grand Rapids, Michigan / Cambridge, U. K.', '1982', 'G. H. R. Horsley, ed.'],
    ];
    for (const [volume, contributor, title, city, year, noteAuthor] of samples) {
        // The user supplied these readings; this tests formatting, not their bibliographic accuracy.
        const citation = `${contributor} ${title}. New Documents Illustrating Early Christianity, vol. ${volume}. ${city}: Wm. B. Eerdmans Publishing Co., ${year}.`;
        assert.equal(c.normalizeAutoFilledCitation(citation), citation);
        const variants = c.buildCitationVariantsFromBibliography(citation);
        assert.equal(variants.footnote,
            `${noteAuthor}, ${title}, New Documents Illustrating Early Christianity, vol. ${volume} (${volume === 1 ? 'Grand Rapids, MI' : city}: Wm. B. Eerdmans, ${year}).`);
        assert.equal(variants.short, `${contributor} ${title}, vol. ${volume}`);
    }
});

test('structured scan fields drive all displays and italics without reparsing punctuation', async () => {
    const { context: c, fields } = formatter();
    const parts = { contributor: 'Horsley, G. H. R., ed.', title: 'St. Paul, the ASCA Model, and the LXX: Readings Published in 1978',
        responsibilityStatement: '', edition: '2nd ed.', series: 'New Documents Illustrating Early Christianity',
        seriesNumber: 'vol. 3', city: 'Grand Rapids', publisher: 'Wm. B. Eerdmans', year: '1983' };
    const before = JSON.stringify(parts);
    const citation = `${parts.contributor} ${parts.title}. ${parts.edition} ${parts.series}, ${parts.seriesNumber}. ${parts.city}: ${parts.publisher}, ${parts.year}.`;
    const firstContributor = { givenNames: 'G. H. R.', familyName: 'Horsley', suffix: '' };
    fields.dropboxUrl.value = 'book';
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    let requests = 0;
    c.fetch = async () => {
        requests++;
        return { ok: true, json: async () => ({ source: 'ai', heading: citation, title: parts.title,
            edition: parts.edition, firstContributor, citationParts: parts }) };
    };
    const manualParser = c.parseBibliographyCitation;
    c.parseBibliographyCitation = () => assert.fail('structured metadata must not be reparsed at periods');
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(requests, 1);
    assert.equal(JSON.stringify(parts), before);
    assert.equal(fields.citation.value, citation);
    assert.equal(fields.footnoteCitation.value,
        `G. H. R. Horsley, ed., ${parts.title}, 2nd ed., ${parts.series}, vol. 3 (Grand Rapids: Wm. B. Eerdmans, 1983).`);
    assert.equal(fields.shortCitation.value, `${parts.contributor} ${parts.title}, 2nd ed., vol. 3`);
    assert.equal(fields.citationPreview.innerHTML,
        `${parts.contributor} <em>${parts.title}</em>. 2nd ed. ${parts.series}, vol. 3. Grand Rapids: Wm. B. Eerdmans, 1983.`);
    c.parseBibliographyCitation = manualParser;
    fields.citation.value = 'Horsley, G. H. R., ed. A Manually Corrected Title. London: Wm. B. Eerdmans, 1990.';
    fields.citation.input();
    fields.citation.change.call(fields.citation);
    assert.equal(fields.footnoteCitation.value, 'G. H. R. Horsley, ed., A Manually Corrected Title (London: Wm. B. Eerdmans, 1990).');
    assert.equal(fields.shortCitation.value, 'Horsley, G. H. R., ed. A Manually Corrected Title');
    fields.footnoteCitation.value = 'My manual footnote';
    fields.shortCitation.value = 'My manual short line';
    c.fillDerivedCitationFields(fields.citation.value);
    assert.equal(fields.footnoteCitation.value, 'My manual footnote');
    assert.equal(fields.shortCitation.value, 'My manual short line');
    assert.equal(requests, 1);
});

test('corrected structured titles and subtitles retain their casing, acronyms and full italic span', async () => {
    // Formatted Worker replies: transport/display checks, not fresh page readings.
    for (const [familyName, givenNames, title, coauthor = ''] of [
        ['Tamez', 'Elsa', 'The Amnesty of Grace: Justification by Faith from a Latin American Perspective'],
        ['Smith', 'Ada', 'The ASCA National Model: A Guide to the LXX'],
        ['Homan', 'David', 'Orchestrating Connection: How to Build Purposeful Community in a Tribal World', 'Noah Askin'],
    ]) {
        const { context: c, fields } = formatter();
        const contributor = `${familyName}, ${givenNames}${coauthor ? ', and ' + coauthor : ''}`;
        const footnoteContributors = `${givenNames} ${familyName}${coauthor ? ' and ' + coauthor : ''}`;
        const citation = `${contributor}. ${title}.`;
        const parts = { contributor, title, responsibilityStatement: '', edition: '',
            series: '', seriesNumber: '', city: '', publisher: '', year: '' };
        fields.dropboxUrl.value = 'book';
        c.showStatus = () => {};
        c.getCitationPageNumbers = () => [1];
        c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
        let requests = 0;
        c.fetch = async () => {
            requests++;
            return { ok: true, json: async () => ({ source: 'ai', heading: citation, title,
                firstContributor: { givenNames, familyName, suffix: '' }, citationParts: parts }) };
        };
        await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
        assert.equal(fields.citation.value, citation);
        assert.equal(fields.footnoteCitation.value, `${footnoteContributors}, ${title}.`);
        assert.equal(fields.shortCitation.value, `${contributor}. ${title}`);
        assert.equal(fields.citationPreview.innerHTML, `${contributor}. <em>${title}</em>.`);
        assert.equal(parts.title, title);
        const manual = `${contributor}. My Manual TITLE: Keep ASCA and LXX.`;
        fields.citation.value = manual;
        fields.citation.input();
        fields.footnoteCitation.value = 'My Manual Footnote: ASCA and LXX';
        fields.shortCitation.value = 'My Manual Short Display';
        await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
        assert.equal(fields.citation.value, manual);
        assert.equal(fields.footnoteCitation.value, 'My Manual Footnote: ASCA and LXX');
        assert.equal(fields.shortCitation.value, 'My Manual Short Display');
        assert.equal(requests, 1);
    }
});

test('legacy scanned acronym titles still receive their exact italic span', async () => {
    const { context: c, fields } = formatter();
    fields.dropboxUrl.value = 'book';
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    const title = 'The ASCA National Model: Reading the LXX';
    c.requestHeadingSuggestion = async () => ({ source: 'ai', title,
        heading: `Smith, Ada. ${title}. London: Example Press, 2001.` });
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.ok(fields.citationPreview.innerHTML.includes(`<em>${title}</em>`));
});

test('language-aware titles and series retain their casing across displays and manual edits', async () => {
    // Worker-formatted observations: this checks the handoff, not fresh image recognition.
    for (const [title, series] of [
        ['Biblical Counseling and the Psychologies', 'Critical Issues in Biblical Counseling'],
        ['Reading the LXX', 'ASCA Studies in the LXX'],
        ['Early Christian Texts', 'WUNT'],
        ['La Bible à Paris: Une lecture de Jean', 'Études bibliques'],
        ['Die Bibel in Berlin: Eine Einführung in das Neue Testament', 'Studien zum Neuen Testament'],
    ]) {
        const { context: c, fields } = formatter();
        const parts = { contributor: 'Baker, Ernie', title,
            responsibilityStatement: '', edition: '', series, seriesNumber: '',
            city: 'Wapwallopen', publisher: 'Shepherd Press', year: '2023' };
        const citation = `${parts.contributor}. ${parts.title}. ${series}. Wapwallopen: Shepherd Press, 2023.`;
        fields.dropboxUrl.value = 'book';
        c.showStatus = () => {};
        c.getCitationPageNumbers = () => [1];
        c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
        let requests = 0;
        c.requestHeadingSuggestion = async () => {
            requests++;
            return { source: 'ai', heading: citation, title: parts.title, citationParts: parts,
                firstContributor: { givenNames: 'Ernie', familyName: 'Baker', suffix: '' } };
        };
        await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
        assert.equal(fields.citation.value, citation);
        assert.equal(fields.footnoteCitation.value,
            `Ernie Baker, ${parts.title}, ${series} (Wapwallopen: Shepherd Press, 2023).`);
        assert.equal(fields.shortCitation.value, `${parts.contributor}. ${parts.title}`);
        assert.equal(fields.citationPreview.innerHTML,
            `${parts.contributor}. <em>${parts.title}</em>. ${series}. Wapwallopen: Shepherd Press, 2023.`);
        const manual = citation.replace(series, 'My Manual SERIES');
        fields.citation.value = manual;
        fields.citation.input();
        await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
        assert.equal(fields.citation.value, manual);
        assert.equal(requests, 1, 'manual series edits must not trigger another scan');
        assert.equal(parts.series, series, 'manual editing must not mutate the observed fields');
    }
});


test('structured series numbers and title/publisher abbreviations keep their observed boundaries', () => {
    const { context: c } = formatter();
    const base = { contributor: 'Smith, Ada', title: 'The ASCA Model in the U.S. and U.K.',
        responsibilityStatement: '', edition: '', city: 'New York', publisher: 'St. Martin’s Press', year: '2001' };
    for (const [series, seriesNumber, expected] of [
        ['Anchor Bible', '40B', 'Anchor Bible 40B'],
        ['Anchor Bible', '25', 'Anchor Bible 25'],
        ['Anchor Bible', 'IV', 'Anchor Bible IV'],
        ['Septuagint and Cognate Studies', 'no. 2', 'Septuagint and Cognate Studies, no. 2'],
        ['New Documents Illustrating Early Christianity', 'vol. 3', 'New Documents Illustrating Early Christianity, vol. 3'],
    ]) {
        const parts = {...base, series, seriesNumber};
        const before = JSON.stringify(parts);
        const variants = c.buildCitationVariantsFromParts(parts);
        assert.equal(variants.footnote, `Ada Smith, ${base.title}, ${expected} (New York: St. Martin’s Press, 2001).`);
        assert.ok(variants.short.includes(base.title));
        assert.equal(JSON.stringify(parts), before);
    }
});

test('unresolved publisher note stays outside an editable citation with no city placeholder', async () => {
    const { context: c, fields } = formatter();
    const parts = { contributor: 'Editor, Eve, ed.', title: '1972 Proceedings',
        responsibilityStatement: '', edition: '', series: 'A Series', seriesNumber: 'no. 2',
        city: '', publisher: '', year: '1972' };
    const citation = 'Editor, Eve, ed. 1972 Proceedings. A Series, no. 2. 1972.';
    fields.dropboxUrl.value = 'book';
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    let requests = 0;
    c.requestHeadingSuggestion = async () => {
        requests++;
        return { source: 'ai', heading: citation, title: parts.title, citationParts: parts,
            firstContributor: { givenNames: 'Eve', familyName: 'Editor', suffix: '' },
            note: 'Publisher not established from the scanned pages; review this field.' };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(fields.citation.value, citation);
    assert.equal(fields.footnoteCitation.value, 'Eve Editor, ed., 1972 Proceedings, A Series, no. 2 (1972).');
    assert.equal(fields.shortCitation.value, 'Editor, Eve, ed. 1972 Proceedings');
    assert.match(fields.citationSuggestionNote.textContent, /Publisher not established/);
    assert.doesNotMatch(fields.citationPreview.innerHTML, /not established|n\.p\./);
    const manual = citation.replace('no. 2. 1972.', 'no. 2. Example Press, 1972.');
    fields.citation.value = manual;
    fields.citation.input();
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(fields.citation.value, manual);
    assert.equal(requests, 1);
});

for (const [contributor, title, publisher, firstContributor, noteContributor] of [
    ['Frederiks, Martha T., Clinton Bennett, Luis Bernabé Pons, John Chesworth, Stanisław Grodź, Douglas Pratt, and David Thomas, eds.',
        'Christian–Muslim Relations: Primary Sources, Volume 2, 1500–1700', 'Bloomsbury Academic',
        { givenNames: 'Martha T.', familyName: 'Frederiks', suffix: '' }, 'Martha T. Frederiks et al., eds.'],
    ['SBL', 'Reading the LXX', 'SBL Press', null, 'SBL'],
    ['ASCA', 'The ASCA National Model', 'IVP Academic', null, 'ASCA'],
    ['Smith, J.', 'Reading the LXX', 'Wm. B. Eerdmans',
        { givenNames: 'J.', familyName: 'Smith', suffix: '' }, 'J. Smith'],
]) test(`normalized structured publisher and contributors reach every display: ${publisher}`, async () => {
    // Worker-formatted observations test transport/display, not fresh image recognition.
    const { context: c, fields } = formatter();
    const parts = { contributor, title, responsibilityStatement: '', edition: '',
        series: '', seriesNumber: '', city: 'London', publisher, year: '2023' };
    const before = JSON.stringify(parts);
    const authorPrefix = contributor.endsWith('.') ? contributor : contributor + '.';
    const citation = `${authorPrefix} ${title}. London: ${publisher}, 2023.`;
    fields.dropboxUrl.value = 'book';
    c.showStatus = () => {};
    c.getCitationPageNumbers = () => [1];
    c.extractFrontMatterLines = c.renderFrontMatterImages = async () => [];
    let requests = 0;
    c.requestHeadingSuggestion = async () => {
        requests++;
        return { source: 'ai', heading: citation, title, citationParts: parts, firstContributor };
    };
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(fields.citation.value, citation);
    assert.equal(fields.footnoteCitation.value, `${noteContributor}, ${title} (London: ${publisher}, 2023).`);
    assert.equal(fields.shortCitation.value, `${authorPrefix} ${title}`);
    assert.equal(fields.citationPreview.innerHTML, `${authorPrefix} <em>${title}</em>. London: ${publisher}, 2023.`);
    assert.equal(JSON.stringify(parts), before);
    const manual = citation.replace(publisher, 'My Manual PUBLISHER');
    fields.citation.value = manual; fields.citation.input();
    fields.footnoteCitation.value = 'My Manual FOOTNOTE';
    fields.shortCitation.value = 'My Manual SHORT';
    await c.fillCitationFromPdfIfNeeded({}, 'synthetic-password', 'book');
    assert.equal(fields.citation.value, manual);
    assert.equal(fields.footnoteCitation.value, 'My Manual FOOTNOTE');
    assert.equal(fields.shortCitation.value, 'My Manual SHORT');
    assert.equal(JSON.stringify(parts), before, 'manual overrides must not change scanner fields');
    assert.equal(requests, 1, 'manual corrections must not trigger another scan');
});
