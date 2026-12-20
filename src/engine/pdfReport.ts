import { jsPDF } from 'jspdf';
import type { ReportDataBundle } from './reporting';

function fmtMass(val: number | null | undefined, digits = 2, suffix = ' kg'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(digits)}${suffix}`;
}

function fmtShortDate(iso: string | undefined | null): string {
  if (!iso) return 'N/A';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

function truncateText(text: string, maxLen: number): string {
  if (!text) return '';
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}...`;
}

export function generateSurveyPdfBlob(bundle: ReportDataBundle): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const maxW = pageW - margin * 2;
  let y = 18;

  const {
    survey,
    reportMeta,
    selectedPopulationLabel,
    eligibilityBasis,
    confidenceLevel,
    methodologySnapshot,
    datasetSnapshotRef,
    stats,
    bagStats,
    baggageCount,
    categoryBreakdown,
    populationCounts,
    samplingCalc,
    sufficiency,
    routeComparison,
    routeComparisonWarnings,
    quality,
    linkedDevices,
    limitations,
    includeDemoBanner,
    evidencePackage,
  } = bundle;

  const shortDigest = evidencePackage.integrityDigest.slice(0, 12);

  const addHeaderFooter = (pageNum: number, totalPages: number) => {
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageH - 14, pageW - margin, pageH - 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const banner = includeDemoBanner ? 'DEMO DATA - NOT ACTUAL AIRLINE MEASUREMENTS | ' : '';
    doc.text(
      `${banner}Definite Weight | ${survey.referenceId} | v${reportMeta.versionNumber} | ${confidenceLevel}% CI | SHA-256:${shortDigest}`,
      margin,
      pageH - 9.5
    );
    doc.text(`Page ${pageNum} of ${totalPages}`, pageW - margin, pageH - 9.5, {
      align: 'right',
    });
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageH - 19) {
      doc.addPage();
      y = 18;
    }
  };

  const addSectionHeading = (title: string) => {
    ensureSpace(16);
    doc.setFillColor(16, 36, 58);
    doc.rect(margin, y, maxW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(255, 255, 255);
    doc.text(title, margin + 3, y + 5.2);
    y += 11.5;
    doc.setTextColor(23, 43, 58);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
  };

  const addSubheading = (title: string) => {
    ensureSpace(10);
    y += 1.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(16, 36, 58);
    doc.text(title, margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(23, 43, 58);
  };

  const addParagraph = (text: string, spacingAfter = 3.5, fontSize = 8.8) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(23, 43, 58);
    const lines = doc.splitTextToSize(text, maxW);
    ensureSpace(lines.length * (fontSize * 0.46) + spacingAfter);
    doc.text(lines, margin, y);
    y += lines.length * (fontSize * 0.46) + spacingAfter;
  };

  const addKeyValueRow = (label: string, value: string, monoValue = false) => {
    const labelW = 58;
    const valW = maxW - labelW;
    doc.setFont(monoValue ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(monoValue ? 8 : 8.8);
    const valLines = doc.splitTextToSize(String(value), valW);
    const rowH = Math.max(5.2, valLines.length * 4 + 1.4);
    ensureSpace(rowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.6);
    doc.setTextColor(100, 116, 139);
    doc.text(label, margin, y);

    doc.setFont(monoValue ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(monoValue ? 7.8 : 8.8);
    doc.setTextColor(23, 43, 58);
    doc.text(valLines, margin + labelW, y);
    y += rowH;
  };

  const addCompactTable = (
    columns: { header: string; width: number; align?: 'left' | 'right' }[],
    rows: string[][],
    fontSize = 7.4
  ) => {
    const lineH = fontSize * 0.47;
    const drawHeader = () => {
      ensureSpace(9);
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y - 3.5, maxW, 6.2, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.line(margin, y + 2.7, margin + maxW, y + 2.7);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fontSize);
      doc.setTextColor(51, 65, 85);
      let x = margin + 1.5;
      for (const col of columns) {
        if (col.align === 'right') {
          doc.text(col.header, x + col.width - 3, y + 0.5, { align: 'right' });
        } else {
          doc.text(col.header, x, y + 0.5);
        }
        x += col.width;
      }
      y += 5.5;
    };

    drawHeader();

    rows.forEach((row, rIdx) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fontSize);
      const wrappedCols = columns.map((col, cIdx) =>
        doc.splitTextToSize(row[cIdx] ?? '', Math.max(8, col.width - 3))
      );
      const maxLines = Math.max(1, ...wrappedCols.map((w) => w.length));
      const rowH = maxLines * lineH + 2.4;

      if (y + rowH > pageH - 19) {
        doc.addPage();
        y = 18;
        drawHeader();
      }

      if (rIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y - 2.9, maxW, rowH, 'F');
      }

      doc.setTextColor(23, 43, 58);
      let x = margin + 1.5;
      for (let cIdx = 0; cIdx < columns.length; cIdx++) {
        const col = columns[cIdx];
        const lines = wrappedCols[cIdx];
        if (col.align === 'right') {
          doc.text(lines, x + col.width - 3, y + 0.4, { align: 'right' });
        } else {
          doc.text(lines, x, y + 0.4);
        }
        x += col.width;
      }

      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y - 2.9 + rowH, margin + maxW, y - 2.9 + rowH);
      y += rowH;
    });

    y += 3;
  };

  // ============================================================================
  // COVER PAGE
  // ============================================================================
  doc.setFillColor(11, 23, 38);
  doc.rect(0, 0, pageW, 66, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(148, 184, 224);
  doc.text('DEFINITE WEIGHT — EASA CAT.POL.MAB.100(e) EVIDENCE PACKAGE', margin, 21);

  doc.setFontSize(19);
  doc.setTextColor(255, 255, 255);
  const titleLines = doc.splitTextToSize(survey.name, maxW);
  doc.text(titleLines, margin, 34);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    'Automated Operational Survey, Gate Telemetry, Calibration & Compliance Audit Trail',
    margin,
    55
  );

  y = 75;
  if (includeDemoBanner) {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(217, 139, 32);
    doc.rect(margin, y, maxW, 11, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(146, 64, 14);
    doc.text(
      'DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS (Synthetic Demonstration Package)',
      margin + 4,
      y + 6.9
    );
    y += 16;
  }

  addKeyValueRow('Package ID:', evidencePackage.packageId, true);
  addKeyValueRow('Regulatory Standard:', evidencePackage.standard);
  addKeyValueRow('Airline / Organisation:', evidencePackage.organisationName);
  addKeyValueRow('AOC Reference:', evidencePackage.aocReference, true);
  addKeyValueRow('Survey ID / Reference:', `${survey.id} (${survey.referenceId})`);
  addKeyValueRow('Survey Type:', survey.surveyType);
  addKeyValueRow('Reporting Period:', reportMeta.reportingPeriod);
  addKeyValueRow('Assembled At (UTC):', fmtShortDate(evidencePackage.assembledAt), true);
  addKeyValueRow('Assembled By:', evidencePackage.assembledBy);
  addKeyValueRow('Package Version:', `v${reportMeta.versionNumber}`, true);
  addKeyValueRow('Dataset Snapshot Ref:', datasetSnapshotRef, true);
  addKeyValueRow('Selected Population:', selectedPopulationLabel);
  addKeyValueRow(
    'Eligibility Basis:',
    eligibilityBasis === 'survey' ? 'Survey-Eligible Records' : 'Descriptive-Eligible Records'
  );
  addKeyValueRow('Confidence Level:', `${confidenceLevel}%`);
  addKeyValueRow('Calculation Mode:', bundle.calculationModeLabel);
  addKeyValueRow('SE / CI Method:', stats.confidenceInterval.clusterAssessment?.inferenceMethod || 'Unadjusted (assumes independent observations)');
  addKeyValueRow('Methodology Profile:', `${methodologySnapshot.profileName} (${reportMeta.methodologyVersion})`);
  addKeyValueRow('Regulatory Source:', methodologySnapshot.regulatorySource);
  addKeyValueRow('Regulatory Edition:', bundle.regulatoryProvenance.regulatoryEdition);
  addKeyValueRow(
    'Weighing Units:',
    `${bundle.weighingUnitSummary.totalWeighingUnits} units / ${bundle.weighingUnitSummary.totalPeopleRepresented} people (${bundle.weighingUnitSummary.pairedAdultInfantUnits} paired adult+infant, ${bundle.weighingUnitSummary.legacyStandaloneInfantUnits} legacy infant review)`
  );
  addKeyValueRow('Telemetry Provenance:', evidencePackage.telemetry.provenance);
  addKeyValueRow('Package Readiness Tier:', evidencePackage.readinessTier);
  addKeyValueRow('Authority Review Status:', evidencePackage.authorityStatusNotice);

  // Integrity Digest Box
  y += 2;
  ensureSpace(19);
  doc.setFillColor(245, 247, 250);
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, y, maxW, 16, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(16, 36, 58);
  doc.text('CRYPTOGRAPHIC INTEGRITY DIGEST (SHA-256 OVER CANONICAL EVIDENCE SNAPSHOT)', margin + 3.5, y + 5.5);
  doc.setFont('courier', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(36, 99, 166);
  doc.text(evidencePackage.integrityDigest, margin + 3.5, y + 10.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Canonical payload size: ${evidencePackage.canonicalPayloadBytes.toLocaleString()} bytes. Verify against accompanying JSON evidence manifest.`,
    margin + 3.5,
    y + 14.3
  );
  y += 21;

  // Package Contents Manifest
  addSubheading('Package Contents Manifest');
  addCompactTable(
    [
      { header: 'Section', width: 20 },
      { header: 'Document Section Title', width: maxW - 50 },
      { header: 'Items / Count', width: 30, align: 'right' },
    ],
    evidencePackage.sectionsIncluded.map((s) => [s.id.toUpperCase(), s.title, String(s.recordCount)]),
    7.6
  );

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageW - margin, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const discLines = doc.splitTextToSize(evidencePackage.mandatoryDisclaimer, maxW);
  ensureSpace(discLines.length * 3.8 + 4);
  doc.text(discLines, margin, y);

  // ============================================================================
  // SECTION 1: EXECUTIVE SUMMARY
  // ============================================================================
  doc.addPage();
  y = 18;
  let secNum = 1;

  addSectionHeading(`${secNum++}. Executive Summary`);
  addParagraph(
    survey.description ||
      'Operational passenger-weight survey compiled for statistical analysis and compliance evidence review.'
  );
  addKeyValueRow('Selected Population:', selectedPopulationLabel);
  addKeyValueRow('Routes Covered:', survey.routes.map((r) => r.routeCode).join(', ') || 'None');
  addKeyValueRow(
    'Aircraft & Cabin:',
    `${survey.aircraftType} (${survey.seatingCapacity} seats, ${survey.cabinConfiguration})`
  );
  addKeyValueRow(
    'Eligible Sample Size (n):',
    `${stats.n.toLocaleString()} observations (${eligibilityBasis === 'survey' ? 'survey-eligible' : 'descriptive-eligible'})`
  );
  addKeyValueRow(
    `Descriptive Mean (${confidenceLevel}% Student's t CI):`,
    stats.n > 0 && stats.mean !== null
      ? stats.confidenceInterval.lowerBound !== null &&
        stats.confidenceInterval.upperBound !== null
        ? `${stats.mean.toFixed(2)} kg (${confidenceLevel}% CI: ${stats.confidenceInterval.lowerBound.toFixed(2)} to ${stats.confidenceInterval.upperBound.toFixed(2)} kg, rel. margin ±${stats.confidenceInterval.relativeMarginOfErrorPct?.toFixed(2) ?? 'N/A'}%)`
        : `${stats.mean.toFixed(2)} kg (${confidenceLevel}% CI: N/A - single observation)`
      : 'N/A'
  );
  addKeyValueRow(
    'EASA GM2 Achieved Relative Accuracy:',
    `All-Adult ${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} (<= ${sufficiency.easaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%) | Male ${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} | Female ${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null ? `${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} (<= ${sufficiency.genderTargetRelativeAccuracyPct.toFixed(2)}%)`
  );
  addKeyValueRow(
    'Flight-Cluster Limitation:',
    'Unadjusted (independent-observation approximation; intra-flight correlation not adjusted)'
  );
  addKeyValueRow(
    'Statistical Sufficiency:',
    `${sufficiency.statisticalSufficiency.status} — ${sufficiency.statisticalSufficiency.summary}`
  );
  addKeyValueRow(
    'Standard-Mass Eligibility:',
    `All-Adult: ${sufficiency.standardMassEligibility.allAdultMean.eligibilityStatus} | Male: ${sufficiency.standardMassEligibility.maleMean.eligibilityStatus} | Female: ${sufficiency.standardMassEligibility.femaleMean.eligibilityStatus} | Baggage: ${sufficiency.standardMassEligibility.checkedBaggageMean.eligibilityStatus} | Ratio-Weighted: ${sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.eligibilityStatus}`
  );
  addKeyValueRow(
    'Representativeness Review:',
    sufficiency.coverageReviewCompleted
      ? `Completed (${sufficiency.representativenessReviewedCount}/${sufficiency.representativenessTotalCount} dimensions verified)`
      : `Representativeness assessment pending (${sufficiency.representativenessReviewedCount}/${sufficiency.representativenessTotalCount} reviewed)`
  );
  addKeyValueRow('Calibration Validation:', `${evidencePackage.calibrationAudit.overallStatus} (${evidencePackage.calibrationAudit.validCount} valid, ${evidencePackage.calibrationAudit.warningCount} warning, ${evidencePackage.calibrationAudit.defectCount} defect)`);
  addKeyValueRow(
    '15-Point Checklist:',
    `${evidencePackage.checklistSummary.satisfied} satisfied, ${evidencePackage.checklistSummary.partial} in progress, ${evidencePackage.checklistSummary.actionRequired} action required, ${evidencePackage.checklistSummary.manualRequired} manual attestation, ${evidencePackage.checklistSummary.discrepancies} discrepancy flag(s)`
  );
  addKeyValueRow('Data Quality Indicator:', `${quality.overallScore} / 100 (administrative indicator only)`);
  addKeyValueRow('Authority Review Status:', evidencePackage.authorityStatusNotice);

  // ============================================================================
  // SECTION 2: POPULATION & ELIGIBILITY BREAKDOWN
  // ============================================================================
  addSectionHeading(`${secNum++}. Population & Eligibility Breakdown`);
  addCompactTable(
    [
      { header: 'Eligibility / Cohort Metric', width: maxW - 40 },
      { header: 'Count', width: 40, align: 'right' },
    ],
    [
      ['Total Recorded Measurements', populationCounts.totalRecorded.toLocaleString()],
      ['Descriptively Eligible', populationCounts.descriptiveEligible.toLocaleString()],
      ['Survey-Eligible (All Categories)', populationCounts.surveyEligible.toLocaleString()],
      ['All-Adult Eligible (Male + Female + Adult All)', populationCounts.allAdultEligible.toLocaleString()],
      ['Male Observations (Eligible)', populationCounts.maleObserved.toLocaleString()],
      ['Female Observations (Eligible)', populationCounts.femaleObserved.toLocaleString()],
      ...(populationCounts.adultUnspecifiedObserved > 0
        ? [['Adult (All, Unspecified Sex)', populationCounts.adultUnspecifiedObserved.toLocaleString()]]
        : []),
      ['Child Observations (Eligible, Separate Cohort)', populationCounts.childrenObserved.toLocaleString()],
      ['Infant Observations (Eligible, Separate Cohort)', populationCounts.infantsObserved.toLocaleString()],
      ['Excluded Observations (Explicit)', populationCounts.excluded.toLocaleString()],
      ['Flagged Observations (QA Review)', populationCounts.flagged.toLocaleString()],
    ],
    7.8
  );

  addSubheading('Category-Specific Statistical Summary');
  addCompactTable(
    [
      { header: 'Category', width: 58 },
      { header: 'n', width: 16, align: 'right' },
      { header: 'Mean', width: 28, align: 'right' },
      { header: 'SD', width: 28, align: 'right' },
      { header: `${confidenceLevel}% CI`, width: maxW - 130, align: 'right' },
    ],
    categoryBreakdown.map((row) => [
      row.label,
      String(row.n),
      fmtMass(row.mean),
      fmtMass(row.stdDev),
      row.ciLower !== null && row.ciUpper !== null
        ? `${row.ciLower.toFixed(2)} - ${row.ciUpper.toFixed(2)} kg`
        : 'N/A',
    ]),
    7.6
  );

  // ============================================================================
  // SECTION 3: METHODOLOGY & SAMPLING DESIGN
  // ============================================================================
  addSectionHeading(`${secNum++}. Methodology & Sampling Design`);
  addKeyValueRow('Regulatory Source:', methodologySnapshot.regulatorySource);
  addKeyValueRow('Regulatory Revision:', methodologySnapshot.regulatoryRevision);
  addKeyValueRow('Profile Version:', `${methodologySnapshot.profileName} (${methodologySnapshot.version})`);
  addKeyValueRow('Date Checked:', methodologySnapshot.dateChecked);
  addKeyValueRow('Applicable Scope:', methodologySnapshot.applicableScope);
  if (samplingCalc) {
    addKeyValueRow('Planning Confidence Level:', `${confidenceLevel}% (z = ${samplingCalc.zValue.toFixed(4)})`);
    addKeyValueRow(
      'All-Adult Target Accuracy:',
      `E = ${fmtMass(samplingCalc.allAdultAbsoluteMarginKg)}, Statistical n = ${samplingCalc.allAdultStatisticalSample?.toLocaleString() ?? 'N/A'}`
    );
    addKeyValueRow('Configured Numerical Minimum:', `${samplingCalc.regulatoryMinimum.toLocaleString()} adult pax`);
    addKeyValueRow('Final Required Target:', `${samplingCalc.finalRequiredSample.toLocaleString()} adult pax`);
    if (samplingCalc.maleStatisticalSample !== null && samplingCalc.femaleStatisticalSample !== null) {
      addKeyValueRow(
        'Separate Male / Female Targets:',
        `Male: ${samplingCalc.maleStatisticalSample.toLocaleString()} (actual ${sufficiency.categorySufficiency.male?.actual ?? 0}) | Female: ${samplingCalc.femaleStatisticalSample.toLocaleString()} (actual ${sufficiency.categorySufficiency.female?.actual ?? 0})`
      );
    }
  }
  addSubheading('EASA GM2 Relative Accuracy Summary');
  addCompactTable(
    [
      { header: 'Cohort', width: 42 },
      { header: 'n / Req', width: 28, align: 'right' },
      { header: 'Mean (kg)', width: 24, align: 'right' },
      { header: 'SD (kg)', width: 22, align: 'right' },
      { header: 'GM2 er', width: 24, align: 'right' },
      { header: 'Limit', width: 20, align: 'right' },
      { header: 'Status', width: maxW - 160, align: 'right' },
    ],
    [
      [
        'All-Adult',
        `${sufficiency.easaRelativeAccuracy.n} / ${sufficiency.requiredSample}`,
        fmtMass(sufficiency.easaRelativeAccuracy.mean),
        fmtMass(sufficiency.easaRelativeAccuracy.stdDev),
        sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct !== null
          ? `${sufficiency.easaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%`
          : 'N/A',
        `<=${sufficiency.easaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%`,
        sufficiency.easaRelativeAccuracy.thresholdMet ? 'Met' : 'Not Met',
      ],
      [
        'Male',
        `${sufficiency.maleEasaRelativeAccuracy.n} / ${sufficiency.categorySufficiency.male?.required ?? '-'}`,
        fmtMass(sufficiency.maleEasaRelativeAccuracy.mean),
        fmtMass(sufficiency.maleEasaRelativeAccuracy.stdDev),
        sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null
          ? `${sufficiency.maleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%`
          : 'N/A',
        `<=${sufficiency.maleEasaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%`,
        sufficiency.maleEasaRelativeAccuracy.thresholdMet ? 'Met' : 'Not Met',
      ],
      [
        'Female',
        `${sufficiency.femaleEasaRelativeAccuracy.n} / ${sufficiency.categorySufficiency.female?.required ?? '-'}`,
        fmtMass(sufficiency.femaleEasaRelativeAccuracy.mean),
        fmtMass(sufficiency.femaleEasaRelativeAccuracy.stdDev),
        sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct !== null
          ? `${sufficiency.femaleEasaRelativeAccuracy.achievedRelativeAccuracyPct.toFixed(3)}%`
          : 'N/A',
        `<=${sufficiency.femaleEasaRelativeAccuracy.targetRelativeAccuracyPct.toFixed(2)}%`,
        sufficiency.femaleEasaRelativeAccuracy.thresholdMet ? 'Met' : 'Not Met',
      ],
      ...(sufficiency.baggageSufficiency.requiredForSurveyType ||
      sufficiency.baggageSufficiency.actualPieces > 0
        ? [
            [
              'Checked Baggage',
              `${sufficiency.baggageSufficiency.actualPieces} / ${sufficiency.baggageSufficiency.finalRequiredPieces}`,
              fmtMass(sufficiency.baggageSufficiency.unroundedMeanKg, 3, ''),
              fmtMass(bagStats.stdDev, 2, ''),
              sufficiency.baggageSufficiency.achievedRelativeAccuracyPct !== null
                ? `${sufficiency.baggageSufficiency.achievedRelativeAccuracyPct.toFixed(3)}%`
                : 'N/A',
              `<=${sufficiency.baggageSufficiency.targetRelativeAccuracyPct.toFixed(2)}%`,
              sufficiency.baggageSufficiency.status,
            ],
          ]
        : []),
    ],
    7.2
  );
  addKeyValueRow(
    'All-Adult Ratio Assessment:',
    `${sufficiency.allAdultRatioAssessment.modeLabel} (${sufficiency.allAdultRatioAssessment.regulatoryRef}) — ${sufficiency.allAdultRatioAssessment.statusLabel} [source: ${sufficiency.allAdultRatioAssessment.evidenceSourceType ?? 'standard_reference'}, flights: ${sufficiency.allAdultRatioAssessment.distinctFlightInstanceCount ?? sufficiency.allAdultRatioAssessment.representativeFlightCount ?? 0}, verified: ${sufficiency.allAdultRatioAssessment.evidenceVerified ? 'yes' : 'no'}]`
  );
  addKeyValueRow(
    'Ratio-Weighted All-Adult Mean:',
    sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== null &&
      sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg !== undefined
      ? `${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanUnroundedKg.toFixed(2)} kg unrounded / ${
          sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.proposedStandardMassKg !== null
            ? `${sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.proposedStandardMassKg} kg proposed`
            : `${sufficiency.allAdultRatioAssessment.ratioWeightedAllAdultMeanRoundedKg} kg provisional (NOT valid final)`
        } [${sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.eligibilityStatus}] | Pooled: ${sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== null && sufficiency.allAdultRatioAssessment.pooledAdultMeanKg !== undefined ? `${sufficiency.allAdultRatioAssessment.pooledAdultMeanKg.toFixed(2)} kg` : 'N/A'}${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== null && sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg !== undefined ? ` (delta ${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg >= 0 ? '+' : ''}${sufficiency.allAdultRatioAssessment.pooledVsRatioDeltaKg.toFixed(2)} kg)` : ''}`
      : `Unavailable (${sufficiency.standardMassEligibility.ratioWeightedAllAdultMean.eligibilityStatus})`
  );
  addKeyValueRow(
    'Aircraft-Seat Applicability:',
    `[${sufficiency.aircraftApplicability.aircraftCategory} · ${sufficiency.aircraftApplicability.verificationStatus}] ${sufficiency.aircraftApplicability.smallAeroplaneBandLabel} | All-adult revised (30+): ${sufficiency.aircraftApplicability.allAdultRevisedAllowed ? 'Yes' : 'No'} | Sample floor (40-seat/50x): ${sufficiency.aircraftApplicability.passengerSampleFloorRule}`
  );
  if (
    sufficiency.baggageSufficiency.requiredForSurveyType ||
    sufficiency.baggageSufficiency.actualPieces > 0
  ) {
    const bs = sufficiency.baggageSufficiency;
    const bagStd = sufficiency.standardMassEligibility.checkedBaggageMean;
    addKeyValueRow(
      'Checked-Baggage Sufficiency:',
      `[${bs.status}] ${bs.actualPieces.toLocaleString()} / ${bs.finalRequiredPieces.toLocaleString()} pcs (GM2 er ${bs.achievedRelativeAccuracyPct !== null ? `${bs.achievedRelativeAccuracyPct.toFixed(3)}%` : 'N/A'} vs <=${bs.targetRelativeAccuracyPct.toFixed(2)}%) — ${bs.rationale}`
    );
    addKeyValueRow(
      'Baggage Standard Mass (0.5 kg):',
      `Unrounded Mean: ${fmtMass(bs.unroundedMeanKg, 3)} | Proposed Standard Mass: ${
        bagStd.proposedStandardMassKg !== null
          ? `${bagStd.proposedStandardMassKg.toFixed(1)} kg`
          : `Not Eligible (${bagStd.eligibilityStatus}${bagStd.provisionalEstimateKg !== null ? `; provisional ${bagStd.provisionalEstimateKg.toFixed(1)} kg` : ''})`
      } | Rounding: ${bs.roundingMethodology} | Source: ${bs.calculationSource} | Ref: ${bs.regulatoryRef}`
    );
  }
  addSubheading('Revised Standard-Mass Eligibility Matrix (Authority Approval Never Automated)');
  addCompactTable(
    [
      { header: 'Mass Output', width: 42 },
      { header: 'Unrounded', width: 22, align: 'right' },
      { header: 'Proposed / Prov.', width: 28, align: 'right' },
      { header: 'Eligibility Status', width: 34 },
      { header: 'Rounding & Regulatory Ref', width: maxW - 126 },
    ],
    [
      sufficiency.standardMassEligibility.allAdultMean,
      sufficiency.standardMassEligibility.maleMean,
      sufficiency.standardMassEligibility.femaleMean,
      sufficiency.standardMassEligibility.checkedBaggageMean,
      sufficiency.standardMassEligibility.ratioWeightedAllAdultMean,
    ].map((item) => [
      item.label,
      fmtMass(item.unroundedMeanKg, 3),
      item.proposedStandardMassKg !== null
        ? `${item.key === 'checkedBaggageMean' ? item.proposedStandardMassKg.toFixed(1) : item.proposedStandardMassKg} kg`
        : item.provisionalEstimateKg !== null
        ? `${item.key === 'checkedBaggageMean' ? item.provisionalEstimateKg.toFixed(1) : item.provisionalEstimateKg} kg (Prov.)`
        : 'N/A',
      item.eligibilityStatus,
      `${item.roundingMethodology} | ${item.regulatoryRef}`,
    ]),
    6.9
  );
  addKeyValueRow('Primary Measurement Method:', survey.primaryMethod);
  addParagraph(
    `Registered Devices: ${linkedDevices.map((d) => `${d.deviceId} (${d.manufacturer} ${d.model}, cert ${d.calibrationCertRef || 'missing'}, exp ${d.calibrationExpiryDate || 'N/A'})`).join('; ') || 'None linked'}`,
    3,
    8.2
  );

  // ============================================================================
  // SECTION 4: SMART MAT GATE TELEMETRY & INGESTION TRAIL
  // ============================================================================
  const tel = evidencePackage.telemetry;
  addSectionHeading(`${secNum++}. Smart Mat Gate Telemetry & Ingestion Trail`);
  addKeyValueRow('Telemetry Provenance:', tel.provenance);
  addKeyValueRow('Snapshot Ingested At:', fmtShortDate(tel.ingestedAt), true);
  addKeyValueRow('Transport Mode:', tel.transportMode);
  addKeyValueRow(
    'Station Fleet Status:',
    `${tel.linkedStationsCount} linked (${tel.onlineStationsCount} online, ${tel.offlineStationsCount} offline, ${tel.faultOrMaintenanceCount} fault/maintenance)`
  );
  addKeyValueRow(
    'Ingestion Counters:',
    `${tel.totalSyncedMeasurements} synced | ${tel.totalPendingQueue} pending offline queue | ${tel.totalRejectedAtGate} rejected (HTTP 422) | ${tel.totalDuplicatesBlocked} duplicate blocked (HTTP 409)`
  );
  addKeyValueRow(
    'Non-Response (No Substitution):',
    `${tel.totalDeclinedNoReplacement} declined, ${tel.totalUnavailableNoReplacement} unavailable of ${tel.totalSelectedForSampling} selected (${tel.nonResponseRatePct !== null ? `${tel.nonResponseRatePct.toFixed(1)}%` : 'N/A'})`
  );
  addParagraph(`Privacy & PII Stripping Protocol: ${tel.privacyProtocolSummary}`, 3, 8.2);

  if (tel.stations.length > 0) {
    addSubheading('Linked Smart Mat Station Inventory');
    addCompactTable(
      [
        { header: 'Station / Gate', width: 32 },
        { header: 'Mode / Device', width: 28 },
        { header: 'FW / Stability', width: 28 },
        { header: 'Zero Offset', width: 22, align: 'right' },
        { header: 'Sync / Q / Rej', width: 24, align: 'right' },
        { header: 'Status', width: maxW - 134 },
      ],
      tel.stations.map((s) => [
        `${s.stationId}\n${s.airport} Gate ${s.boardingGate}`,
        `${s.simulated ? 'SIMULATOR' : 'HARDWARE'}\n${s.deviceId}`,
        `FW ${s.firmwareVersion}\n${s.stabilityWindowMs}ms / <=${s.maxSpreadKg}kg`,
        `${s.zeroOffsetKg >= 0 ? '+' : ''}${s.zeroOffsetKg.toFixed(2)} kg\n(tol +/-${s.zeroToleranceKg.toFixed(2)})`,
        `${s.syncedMeasurementsCount} / ${s.pendingQueueCount + s.retryingQueueCount} / ${s.rejectedLogCount}`,
        `${s.telemetryStatus}\n${s.operationalStatus}`,
      ]),
      7.1
    );
  } else {
    addParagraph('No Smart Measurement Stations are currently assigned to this survey.', 3, 8.4);
  }

  if (tel.recentLogs.length > 0) {
    addSubheading(`Recent Gate Telemetry Ingestion Logs (showing ${Math.min(15, tel.recentLogs.length)} of ${tel.recentLogs.length})`);
    addCompactTable(
      [
        { header: 'UTC Timestamp', width: 28 },
        { header: 'Station', width: 26 },
        { header: 'Outcome', width: 22 },
        { header: 'Detail', width: maxW - 76 },
      ],
      tel.recentLogs.slice(0, 15).map((l) => [
        fmtShortDate(l.timestamp),
        l.stationId,
        `${l.outcome} (${l.httpStatus})`,
        truncateText(l.message, 120),
      ]),
      6.9
    );
  }

  // ============================================================================
  // SECTION 5: DEVICE REGISTRY & CALIBRATION LOG VALIDATION
  // ============================================================================
  const cal = evidencePackage.calibrationAudit;
  addSectionHeading(`${secNum++}. Device Registry & Calibration Log Validation`);
  addKeyValueRow('Overall Calibration Status:', `${cal.overallStatus} (reference date ${cal.referenceDate})`);
  addKeyValueRow(
    'Audited Devices:',
    `${cal.totalAuditedDevices} total (${cal.validCount} valid, ${cal.warningCount} warning, ${cal.defectCount} defect) | ${cal.blockedByCalibrationCount} passenger record(s) impacted by defects`
  );
  if (cal.rows.length > 0) {
    addCompactTable(
      [
        { header: 'Device ID / Model', width: 32 },
        { header: 'Certificate Ref', width: 28 },
        { header: 'Cal / Expiry', width: 26 },
        { header: 'Dev / Spec', width: 20, align: 'right' },
        { header: 'Recs / OOW', width: 18, align: 'right' },
        { header: 'Status', width: 22 },
        { header: 'Checklist', width: maxW - 146 },
      ],
      cal.rows.map((r) => [
        `${r.deviceId}\n${truncateText(`${r.manufacturer} ${r.model}`, 28)}`,
        r.certificateRef || 'MISSING',
        `${r.calibrationDate || 'N/A'}\n${r.expiryDate || 'N/A'}`,
        `${r.maxDeviationKg !== null ? `${r.maxDeviationKg.toFixed(2)}` : 'N/A'} / ${r.accuracySpecKg !== null ? r.accuracySpecKg.toFixed(2) : 'N/A'}`,
        `${r.affectedPassengerCount + r.affectedBaggageCount} / ${r.outOfWindowMeasurementCount}`,
        r.status,
        r.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', '),
      ]),
      7.0
    );
    const calFindings = cal.rows.filter((r) => r.status !== 'Valid' || r.isDynamicMat);
    for (const r of calFindings) {
      addParagraph(`- ${r.deviceId} (${r.status}): ${r.findings.join(' ')}`, 1.8, 7.9);
    }
  }

  // ============================================================================
  // SECTION 6: DATA QUALITY SUMMARY
  // ============================================================================
  addSectionHeading(`${secNum++}. Data Quality Summary`);
  addKeyValueRow('Total Passenger & Baggage Records:', String(quality.totalRecords));
  addKeyValueRow('Valid / Warning / Flagged:', `${quality.validRecords} valid, ${quality.warningRecords} warning, ${quality.flaggedRecords} flagged`);
  addKeyValueRow('Excluded Records:', String(quality.excludedRecords));
  addKeyValueRow('Duplicate / Missing / Protocol Flags:', `${quality.duplicateCount} duplicates, ${quality.missingDataCount} missing fields, ${quality.protocolIssueCount} inclusion flags`);
  addKeyValueRow('Calibration Issue Flags:', String(quality.calibrationIssueCount));
  addKeyValueRow(
    'Component Scores (0-100):',
    `Completeness ${quality.componentScores.completeness} | Validity ${quality.componentScores.validity} | Uniqueness ${quality.componentScores.uniqueness} | Calibration ${quality.componentScores.calibration} | Coverage ${quality.componentScores.coverage}`
  );

  // ============================================================================
  // SECTION 7: EXCLUSION REGISTER & REGULATORY MAPPING
  // ============================================================================
  const exc = evidencePackage.exclusionMapping;
  addSectionHeading(`${secNum++}. Exclusion Register & Regulatory Mapping`);
  addKeyValueRow(
    'Mapped Exclusion Summary:',
    `${exc.ineligiblePassengerCount} ineligible pax (${exc.explicitlyExcludedCount} explicit), ${exc.gateRejectedCount} gate rejections, ${exc.samplingDeclinedCount + exc.samplingUnavailableCount} sampling non-responses, ${exc.baggageExcludedCount} excluded baggage, ${exc.cohortSeparatedNonAdultCount} non-adult cohort-separated (retained)`
  );
  addKeyValueRow(
    'Retained 1.5xIQR Outliers:',
    `${exc.retainedOutlierCount} plausible statistical outlier(s) retained in baseline calculations (never automatically deleted)${exc.retainedOutlierRecordIds.length > 0 ? `: ${exc.retainedOutlierRecordIds.slice(0, 8).join(', ')}` : ''}`
  );

  if (exc.rollups.length > 0) {
    addSubheading('Exclusion & Disposition Rollup by Regulatory Checklist Point');
    addCompactTable(
      [
        { header: 'Category', width: 52 },
        { header: 'Class', width: 34 },
        { header: 'Count', width: 14, align: 'right' },
        { header: 'Checklist', width: 22 },
        { header: 'Regulatory Ref', width: maxW - 122 },
      ],
      exc.rollups.map((r) => [
        r.categoryLabel,
        r.exclusionClass,
        String(r.count),
        r.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', '),
        r.regulatoryRef,
      ]),
      7.2
    );
  }

  const actionableEntries = exc.entries.filter(
    (e) => e.exclusionClass !== 'Cohort Separation (Retained)'
  );
  if (actionableEntries.length > 0) {
    addSubheading(
      `Itemized Exclusion, Rejection & Override Audit Trail (showing ${Math.min(35, actionableEntries.length)} of ${actionableEntries.length})`
    );
    addCompactTable(
      [
        { header: 'Record ID / Flight', width: 30 },
        { header: 'Class / Status', width: 28 },
        { header: 'Orig / Meas kg', width: 22, align: 'right' },
        { header: 'Checklist', width: 16 },
        { header: 'Reason / Audit Justification', width: maxW - 96 },
      ],
      actionableEntries.slice(0, 35).map((e) => [
        `${e.recordId}\n${e.flightNumber} (${e.date})`,
        `${e.recordType}\n${e.reviewStatus}`,
        e.originalMassKg !== null
          ? `${e.originalMassKg.toFixed(1)} / ${e.measuredMassKg !== null ? e.measuredMassKg.toFixed(1) : 'N/A'}`
          : 'N/A',
        e.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', '),
        truncateText(e.reasonSummary, 115),
      ]),
      6.9
    );
  }

  // ============================================================================
  // SECTION 8: STATISTICAL RESULTS
  // ============================================================================
  addSectionHeading(`${secNum++}. Statistical Results — ${selectedPopulationLabel}`);
  if (stats.n > 0) {
    addKeyValueRow('Eligible Sample Size (n):', stats.n.toLocaleString());
    addKeyValueRow('Mean / Median / Mode:', `${fmtMass(stats.mean)} / ${fmtMass(stats.median)} / ${fmtMass(stats.mode)}`);
    addKeyValueRow(
      'Min / Max / Range:',
      `${fmtMass(stats.min, 1)} / ${fmtMass(stats.max, 1)} / ${fmtMass(stats.range, 1)}`
    );
    addKeyValueRow(
      'Std Deviation / Variance:',
      `${fmtMass(stats.stdDev)} / ${stats.variance !== null ? `${stats.variance.toFixed(2)} kg^2` : 'N/A'}`
    );
    addKeyValueRow(
      'Standard Error / CV:',
      `${fmtMass(stats.standardError, 3)} / ${stats.cvPct !== null ? `${stats.cvPct.toFixed(2)}%` : 'N/A'}`
    );
    addKeyValueRow(
      `${confidenceLevel}% t-Confidence Interval:`,
      stats.confidenceInterval.lowerBound !== null &&
        stats.confidenceInterval.upperBound !== null &&
        stats.confidenceInterval.relativeMarginOfErrorPct !== null
        ? `${stats.confidenceInterval.lowerBound.toFixed(2)} - ${stats.confidenceInterval.upperBound.toFixed(2)} kg (+/-${stats.confidenceInterval.relativeMarginOfErrorPct.toFixed(2)}%)`
        : 'N/A (requires n >= 2)'
    );
    addKeyValueRow('Unique Flights Represented:', String(stats.confidenceInterval.flightClusterCount));
    if (stats.outliers.length > 0) {
      addParagraph(
        `Outlier Handling Note: ${stats.outliers.length} statistical 1.5xIQR outlier(s) were detected and flagged for review but retained in baseline calculations.`,
        2.5,
        8.2
      );
    }
  } else {
    addParagraph('No eligible passenger observations available for the selected population and eligibility basis.');
  }

  if (routeComparison.length > 0) {
    addSubheading('Cohort-Isolated Route Comparison Summary (Surveys Never Pooled)');
    addCompactTable(
      [
        { header: 'Survey Cohort', width: 34 },
        { header: 'Route', width: 20 },
        { header: 'Aircraft', width: 22 },
        { header: 'n', width: 14, align: 'right' },
        { header: 'Mean', width: 24, align: 'right' },
        { header: 'SD', width: 22, align: 'right' },
        { header: `${confidenceLevel}% CI`, width: maxW - 136, align: 'right' },
      ],
      routeComparison.map((rc) => [
        rc.surveyReference,
        rc.routeCode,
        rc.aircraftType,
        String(rc.n),
        fmtMass(rc.mean),
        fmtMass(rc.stdDev),
        rc.ciLower !== null && rc.ciUpper !== null
          ? `${rc.ciLower.toFixed(2)} - ${rc.ciUpper.toFixed(2)} kg`
          : 'N/A',
      ]),
      7.2
    );
    for (const w of routeComparisonWarnings.slice(0, 4)) {
      addParagraph(`- Comparability Note: ${w}`, 1.5, 7.8);
    }
  }

  // ============================================================================
  // CHECKED BAGGAGE (STRICTLY SEPARATE)
  // ============================================================================
  if (baggageCount > 0 || sufficiency.baggageSufficiency.requiredForSurveyType) {
    const bs = sufficiency.baggageSufficiency;
    const bagStd = sufficiency.standardMassEligibility.checkedBaggageMean;
    addSectionHeading(`${secNum++}. Checked Baggage Survey Results (Separate Population)`);
    addParagraph(
      'Checked baggage measurements are captured and analysed strictly separately from passenger and carry-on mass.'
    );
    addKeyValueRow('Baggage Sufficiency Status:', `${bs.status} — ${bs.rationale}`);
    addKeyValueRow('Valid Baggage Pieces (n):', `${bagStats.n.toLocaleString()} (excluded/invalid ignored: ${bs.excludedOrInvalidPieces})`);
    addKeyValueRow('Unrounded Mean / Median:', `${fmtMass(bagStats.mean, 3)} / ${fmtMass(bagStats.median, 2)}`);
    addKeyValueRow(
      'Proposed Baggage Standard Mass:',
      bagStd.proposedStandardMassKg !== null
        ? `${bagStd.proposedStandardMassKg.toFixed(1)} kg (Eligible — Pending Authority Approval)`
        : `Not Eligible (${bagStd.eligibilityStatus}${bagStd.provisionalEstimateKg !== null ? `; provisional nearest-0.5 kg estimate: ${bagStd.provisionalEstimateKg.toFixed(1)} kg` : ''})`
    );
    addKeyValueRow('Rounding Methodology:', bs.roundingMethodology);
    addKeyValueRow('Calculation Source & Ref:', `${bs.calculationSource} | ${bs.regulatoryRef}`);
    addKeyValueRow('Std Deviation:', fmtMass(bagStats.stdDev));
    addKeyValueRow(
      `${confidenceLevel}% Confidence Interval:`,
      bagStats.confidenceInterval.lowerBound !== null &&
        bagStats.confidenceInterval.upperBound !== null &&
        bagStats.confidenceInterval.relativeMarginOfErrorPct !== null
        ? `${bagStats.confidenceInterval.lowerBound.toFixed(2)} - ${bagStats.confidenceInterval.upperBound.toFixed(2)} kg (+/-${bagStats.confidenceInterval.relativeMarginOfErrorPct.toFixed(2)}%)`
        : 'N/A'
    );
  }

  // ============================================================================
  // LIMITATIONS
  // ============================================================================
  addSectionHeading(`${secNum++}. Survey Limitations, Assumptions & Quality Caveats`);
  for (const lim of limitations) {
    addParagraph(`- ${lim}`, 1.8, 8.2);
  }

  // ============================================================================
  // DYNAMIC 15-POINT REGULATORY EVIDENCE CHECKLIST
  // ============================================================================
  addSectionHeading(`${secNum++}. Dynamic 15-Point CAT.POL.MAB.100(e) Evidence Checklist`);
  const cs = evidencePackage.checklistSummary;
  addParagraph(
    `Automated verification: ${cs.satisfied}/${cs.total} Satisfied, ${cs.partial} Partial/In Progress, ${cs.actionRequired} Action Required, ${cs.manualRequired} Manual Attestation. Manual operator status: ${cs.manualCompleted}/${cs.total} Completed. Discrepancies flagged: ${cs.discrepancies}.`,
    2.5,
    8.2
  );
  addCompactTable(
    [
      { header: '#', width: 8 },
      { header: 'Requirement / Ref', width: 42 },
      { header: 'Manual / Auto', width: 28 },
      { header: 'Mapped', width: 14, align: 'right' },
      { header: 'Automated Evidence Finding & Refs', width: maxW - 92 },
    ],
    evidencePackage.dynamicChecklist.map((item) => [
      String(item.order).padStart(2, '0'),
      `${item.title}\n${item.regulatoryRef}`,
      `M: ${item.manualStatus}\nA: ${item.automatedStatus}`,
      String(item.mappedExclusionCount),
      `${truncateText(item.automatedFinding, 130)}${item.discrepancyWarning ? '\n[DISCREPANCY FLAGGED]' : ''}${item.attachedDocuments.length > 0 ? `\nDocs: ${item.attachedDocuments.map((d) => d.referenceCode).join(', ')}` : ''}`,
    ]),
    6.8
  );

  // ============================================================================
  // AUDIT TRAIL & CHAIN OF CUSTODY
  // ============================================================================
  addSectionHeading(`${secNum++}. Immutable Audit Trail & Chain of Custody`);
  addParagraph(
    `Showing ${Math.min(25, evidencePackage.chainOfCustodyEvents.length)} of ${evidencePackage.totalAuditEventCount} logged audit event(s) scoped to ${survey.referenceId} and linked Smart Mat stations.`,
    2.5,
    8.1
  );
  if (evidencePackage.chainOfCustodyEvents.length > 0) {
    addCompactTable(
      [
        { header: 'UTC Timestamp', width: 27 },
        { header: 'User / Role', width: 32 },
        { header: 'Action', width: 28 },
        { header: 'Summary', width: maxW - 87 },
      ],
      evidencePackage.chainOfCustodyEvents.slice(0, 25).map((ev) => [
        fmtShortDate(ev.timestamp),
        `${ev.userName}\n${ev.userRole}`,
        ev.actionType,
        truncateText(ev.summary, 115),
      ]),
      6.8
    );
  }

  // ============================================================================
  // INTEGRITY ATTESTATION & SIGN-OFF BLOCK
  // ============================================================================
  addSectionHeading(`${secNum++}. Factual Summary, Integrity Attestation & Sign-Off`);
  addParagraph(
    `This package documents ${stats.n.toLocaleString()} ${eligibilityBasis === 'survey' ? 'survey-eligible' : 'descriptive-eligible'} passenger observations for population "${selectedPopulationLabel}"${baggageCount > 0 ? ` and ${bagStats.n.toLocaleString()} checked-baggage records` : ''} in ${survey.name} (${survey.referenceId}, snapshot ${datasetSnapshotRef}). All-adult sample sufficiency currently stands at ${sufficiency.completionPct.toFixed(1)}% of the ${sufficiency.requiredSample.toLocaleString()} target. ${evidencePackage.mandatoryDisclaimer}`,
    3.5,
    8.4
  );

  addKeyValueRow('SHA-256 Digest:', evidencePackage.integrityDigest, true);
  addKeyValueRow('Authority Review Status:', evidencePackage.authorityStatusNotice);

  y += 2;
  addSubheading('Internal Governance Sign-Off (Competent Authority Acceptance Issued Separately)');
  addCompactTable(
    [
      { header: 'Role / Function', width: 46 },
      { header: 'Nominated Person', width: 48 },
      { header: 'Signature & Date', width: 50 },
      { header: 'Status', width: maxW - 144 },
    ],
    evidencePackage.signOffBlocks.map((s) => [
      `${s.role}\n${s.department}`,
      s.nominatedPerson,
      '________________________\nDate: ____-__-__',
      s.status,
    ]),
    7.4
  );

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    addHeaderFooter(p, totalPages);
  }

  return doc;
}
