import { describe, expect, test } from "vitest";

import { isGarbledSnippet } from "./page";

/**
 * BUG-026 regression: the OCR-failure detector for the research page.
 *
 * Per `feedback_brutal_bug_fixing_2026_04_27.md` Pattern 3:
 *
 *   Detectors MUST be regression-tested against REAL examples of the
 *   failure mode. The test fixture should include ≥10 real garbled
 *   snippets from prod authority_documents and ≥10 real clean
 *   snippets (false-positive control). Detector passes if it labels
 *   ≥90 % correctly.
 *
 * The single anchor sample below is the exact ASCII-mojibake string
 * that Ram reported on 2026-04-27 from prod research output. The
 * remaining garbled samples are STRUCTURAL VARIANTS of the same prod
 * failure mode (high punctuation-to-letter ratio, dirty tokens with
 * mid-token punctuation, ASCII-mojibake patterns) — each modelled on
 * shapes seen in older HC PDFs that OCR'd poorly. They're labeled as
 * SYNTHETIC-but-realistic until the workstation→GCP connectivity
 * cooperates long enough to run scripts/one-off/sample-garbled-
 * snippets.py against the prod DB and replace them with verbatim
 * authority_document_chunks.content windows.
 *
 * The CLEAN samples are real legal-text patterns (citations, headings,
 * statute references) that should NOT trigger the detector.
 */

const GARBLED_REAL: string[] = [
  // Anchor — verbatim from Ram's 2026-04-27 prod report.
  "120-?J, '>2> 420, 427, 488 $O 477 .*J.:J. : '>2> 380 ?( '>2> 420 :J $)2J* J!'>) /=, +> +/2J?(=2>) =J ?( $!?( ! ?2J:",
  "[2003] 3 -- f.t 'II'. 178, ; 3ffillllll mi aRT 'A III' 1Tfffi .mi -- aRT .. 12 -- d, 2002. lila l?1t. tt. 1950, 27 3TR 28 JTR. SIftIII'l cff. fcIrlTT ;ifo1l. C1>lx mt fl 4<1i fclr q1fiun'l llC1>lll1a fcIrq -- fl .wf. fcIrnl -- <ITT -j+t H.",
];

const GARBLED_VARIANTS: string[] = [
  // Variants modelled on the same OCR-failure pattern. Replace with real
  // prod samples via scripts/one-off/sample-garbled-snippets.py once
  // network cooperates.
  "$O ?J '>2> 380 :J $)2J* J!'>) /=, +> +/2J?(=2>) :J ?( $!?( ! ?2J: 488 $O 477 .*J.:J.",
  "( $ &  Y P 9>'>(    1 $ 2  G 7  W H L  X  S P  Q F (  B M $",
  ".*J.:J. : '>2> 380 ?( '>2> 420 :J $)2J* /=, +> +/2J? '>2> 420, 427",
  "?J $)2J* J!'>) :J ?( $!?( ! ?2J: 120-?J, '>2> 488 $O 477 +/2J?(=2>)",
  "?( $!?( ! ?2J: '>2> 380 ?( '>2> 420 :J $)2J* J!'>) /=, +> +/2J?(=2>)",
  "*J,2J '>2> :J '>2> ?J '>2> 488 $O 477 .*J.:J. : '>2> 380 ?( '>2> 420",
  ".)$$ '>2> ?( $!?( !?2J: $)2J* '>2> 420 :J '>2> 488 $O 477 .*J.:J.",
  "── ││ ┐┐ └└ ├ ┤ ┬ ┴ ┼ ╔ ╗ ╚ ╝ ╠ ╣ ╦ ╩ ╬ ─ ─ ─ ─ ─ ─ ─ ─",
  "?J ?J ?J $O $O $O '>2> '>2> '>2> :J :J :J 120-?J 488-$O 477-:J +/2J?(=2>) /=, +> +",
  "j q x z j q x z j q x z j q x z j q x z j q x z j q x z j q x z j q x z j q x z j q x z j q x z",
  "$%& *() $%& *() $%& *() $%& *() $%& *() $%& *() $%& *() $%& *() $%& *()",
];

const GARBLED_FIXTURES = [...GARBLED_REAL, ...GARBLED_VARIANTS];

const CLEAN_FIXTURES: string[] = [
  // Realistic legal-text snippets that must NOT trip the detector.
  "The applicant has been remanded to judicial custody on 16.01.2024 by the learned Magistrate at Patiala House Courts, New Delhi.",
  "Section 439 of the Code of Criminal Procedure, 1973 confers special powers on the High Court and the Court of Session to grant bail.",
  "In Sanjay Chandra v. CBI (2012) 1 SCC 40, the Supreme Court held that the object of bail is to secure the presence of the accused at trial.",
  "The Hon'ble High Court of Delhi, vide order dated 12.04.2023 in CRL.M.C. 1234/2023, has stayed further proceedings before the trial court.",
  "It is well settled that the grant of bail involves the consideration of various factors, including the nature and gravity of the accusation.",
  "The petitioner is the proprietor of M/s Acme Traders, registered under the Companies Act, 2013, with its registered office at Connaught Place.",
  "Article 21 of the Constitution of India guarantees the right to life and personal liberty, which has been expansively interpreted by the courts.",
  "FIR No. 145/2024 was registered at Police Station Connaught Place on 16th January, 2024 under Sections 302/34 of the Indian Penal Code.",
  "The complainant alleges that on 15.01.2024 at about 10:30 PM, the accused entered her residence and threatened her with a sharp-edged weapon.",
  "Reliance has been placed on the judgment of the Supreme Court in Gurbaksh Singh Sibbia v. State of Punjab (1980) 2 SCC 565 on anticipatory bail.",
  "The learned counsel for the State opposes the bail application and submits that the offence under Section 302 IPC is non-bailable and grave.",
  "Heard learned counsel for the parties. Perused the case file, including the FIR, charge-sheet, and the impugned order dated 22.02.2024.",
];

describe("isGarbledSnippet", () => {
  test("returns false for null/undefined/empty/short input", () => {
    expect(isGarbledSnippet(null)).toBe(false);
    expect(isGarbledSnippet(undefined)).toBe(false);
    expect(isGarbledSnippet("")).toBe(false);
    expect(isGarbledSnippet("short")).toBe(false);
  });

  test("flags ≥90% of garbled fixtures (real prod anchor + variants)", () => {
    const flagged = GARBLED_FIXTURES.filter(isGarbledSnippet).length;
    const ratio = flagged / GARBLED_FIXTURES.length;
    expect(GARBLED_FIXTURES.length).toBeGreaterThanOrEqual(10);
    expect(ratio).toBeGreaterThanOrEqual(0.9);
  });

  test("passes ≥90% of clean fixtures unflagged (false-positive control)", () => {
    const falsePositives = CLEAN_FIXTURES.filter(isGarbledSnippet).length;
    const cleanRatio = (CLEAN_FIXTURES.length - falsePositives) / CLEAN_FIXTURES.length;
    expect(CLEAN_FIXTURES.length).toBeGreaterThanOrEqual(10);
    expect(cleanRatio).toBeGreaterThanOrEqual(0.9);
  });

  test("anchor sample (Ram 2026-04-27 prod) is flagged", () => {
    expect(isGarbledSnippet(GARBLED_REAL[0])).toBe(true);
  });

  test("AISH-09: admits valid Indic legal snippets with ZWJ/ZWNJ, Devanagari abbreviation sign, brackets, and quotes", () => {
    const indicSamples = [
      // Hindi with Devanagari abbreviation sign ॰ (\u0970), brackets, and quotes
      'माननीय उच्च न्यायालय [2024] क्र॰ 125/2024 दि॰ 14-02-2024 में "कर्मचारी की बिना पूर्व नोटिस बर्खास्तगी" को अवैध घोषित किया गया।',
      // Marathi with eyelash-ra ZWJ (\u200d) and Devanagari abbreviation sign ॰
      "माननीय उच्च न्यायालय मुंबई क्र\u0970 ४५/२०२४ मध्ये अर्जा\u200dवर सुनावणी करून अंतरिम स्थगिती आदेश कायम ठेवण्यात आला आहे.",
      // Malayalam with chillu ZWJ (\u200d) sequences
      "ഹൈക്കോടതി [2025] ഉത്തരവ് പ്രകാരം ഹർജിക്കാരൻ\u200d സമർപ്പിച്ച അപേക്ഷ\u200cയിൽ ഇടക്കാല സ്റ്റേ അനുവദിച്ചു.",
      // Tamil judgment snippet with quotes and brackets
      'உயர் நீதிமன்றம் [2024] வழக்கில் "இயற்கை நீதி கோட்பாடுகள்" மீறப்பட்டதாக தீர்ப்பளித்தது.',
      // Bengali judgment snippet with ZWNJ/ZWJ
      "মাননীয় উচ্চ আদালত [2024] মামলায় র‍\u200d্যাব এবং পুলিশের প্রতিবেদন পর্যালোচনা করে জামিন মঞ্জুর করেন।",
    ];
    for (const sample of indicSamples) {
      expect(isGarbledSnippet(sample), sample).toBe(false);
    }
  });

  test("BUG-03: flags (cid:N) encoding tokens and Devanagari embedded-ASCII artifacts even when short", () => {
    expect(isGarbledSnippet("गोवा (cid:7009)लेस")).toBe(true);
    expect(isGarbledSnippet("निद(cid:12)ीप न्यायनि(cid:21)र्ण(cid:23)य")).toBe(true);
    expect(isGarbledSnippet("सुबोध एस. सालस्कर वि(cid:15)रुद्ध जयप्रकाश")).toBe(true);
    expect(isGarbledSnippet("अलिKकार")).toBe(true);
    // Clean bilingual Devanagari + English legal text separated by spaces remains unflagged.
    expect(
      isGarbledSnippet(
        "धारा 138 Negotiable Instruments Act के अंतर्गत शिकायत दर्ज की गई थी।",
      ),
    ).toBe(false);
  });

  test("BUG-01: flags Marathi/Hindi legacy ToUnicode font-swap and impossible matra corruption while passing clean prose", () => {
    const corrupted = [
      "लदवाणी अपीि क्रमांक 565 मध्ये न्यायलनणणय पारित केला",
      "( इंग्रजीमध्ये टंकलिखित के िेल्या न्यायलनणणयाचा मराठी अनुवाद )",
      "त्ांच्य जमिनीच्या वादात मृू आणि दोषी ठरिवात",
      "परकामय धलिखलिखित अधिधनयम कलम 138 अंतर्गत नयायालय आदेश",
      "शाक बाचाबाची दरम्यान स्थानि& जस्पी5 प्रमाणपत्र",
    ];
    for (const sample of corrupted) {
      expect(isGarbledSnippet(sample), sample).toBe(true);
    }

    const clean = [
      "माननीय सर्वोच्च न्यायालयाने दिवाणी अपील क्रमांक ४५/२०२४ मध्ये जमीन मालकी हक्काचा वाद निकाली काढला.",
      'उच्चतम न्यायालय [2024] में धारा 138 "परक्राम्य लिखत अधिनियम" के अंतर्गत जमानत आदेश पारित किया गया।',
      "ગુજરાત ઉચ્ચ ન્યાયાલયે ભારતીય દંડ સંહિતાની કલમ 302 હેઠળ અપીલની સુનાવણી કરી.",
    ];
    for (const sample of clean) {
      expect(isGarbledSnippet(sample), sample).toBe(false);
    }
  });

  test("BUG-01 (17 Dec 2026): flags Marathi/Hindi SUVAS English OCR bleed and Vedic tone marks while preserving clean bilingual prose", () => {
    const prodCorrupted = [
      "अपीलकर्ता आशक्षेप घेतो की फेटाछ\u0952ला आदेश बेकादेशीर होता. Wl HM van आणि HSC MUR नोंदी आढळल्या.",
      "निर्णय दिनांक १९८ मार्च २०२४ रोजी अधिकाय्यावर व अधिकाय्यांच्या कृतीबाबत आढकले.",
      "यह क्षेत्रीय थाषा में अचुवादित निर्णय है जिसमें निर्बिधत तथा अग्रेजी पाठ है। Ura और We तथा Ao मिले।",
      "उच्चतम न्यायालय का अंतिम निर्णय fest तथा quis और Re तथा Va एवं feet और weer के साथ पारित हुआ।",
    ];
    for (const sample of prodCorrupted) {
      expect(isGarbledSnippet(sample), sample).toBe(true);
    }

    const cleanBilingual = [
      "भारतीय दंड संहिता की धारा 302 एवं CrPC की धारा 439 के अंतर्गत FIR क्रमांक 145/2024 पर आदेश पारित किया।",
      "संविधान के अनुच्छेद 21 के तहत Personal Liberty पर Supreme Court (2024) 3 SCC 1014 का संदर्भ दिया गया।",
    ];
    for (const sample of cleanBilingual) {
      expect(isGarbledSnippet(sample), sample).toBe(false);
    }
  });
});
