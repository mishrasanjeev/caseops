'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const DATA_EXTRACTION_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </device-transfer>
</data-extraction-rules>
`;

const FULL_BACKUP_CONTENT_XML = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="root" path="." />
  <exclude domain="file" path="." />
  <exclude domain="database" path="." />
  <exclude domain="sharedpref" path="." />
  <exclude domain="external" path="." />
</full-backup-content>
`;

const OPTIONAL_CAMERA_FEATURES = [
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
];

function projectAndroidSecurityManifest(manifest) {
  const root = manifest?.manifest;
  const apps = root?.application;
  if (!Array.isArray(apps) || apps.length !== 1)
    throw new Error('EXACT_ANDROID_APPLICATION_REQUIRED');
  root.$ = root.$ || {};
  if (!root.$['xmlns:tools']) {
    root.$['xmlns:tools'] = 'http://schemas.android.com/tools';
  }
  const app = apps[0];
  app.$ = app.$ || {};
  app.$['android:usesCleartextTraffic'] = 'false';
  const existingReplace = String(app.$['tools:replace'] || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!existingReplace.includes('android:usesCleartextTraffic')) {
    existingReplace.push('android:usesCleartextTraffic');
  }
  app.$['tools:replace'] = existingReplace.join(',');
  app.$['android:dataExtractionRules'] = '@xml/caseops_data_extraction_rules';
  app.$['android:fullBackupContent'] = '@xml/caseops_backup_rules';

  const priorFeatures = Array.isArray(root['uses-feature'])
    ? root['uses-feature']
    : [];
  const retained = priorFeatures.filter(
    (row) => !OPTIONAL_CAMERA_FEATURES.includes(row?.$?.['android:name']),
  );
  for (const name of OPTIONAL_CAMERA_FEATURES) {
    retained.push({
      $: {
        'android:name': name,
        'android:required': 'false',
      },
    });
  }
  root['uses-feature'] = retained;
  return manifest;
}

function writeAndroidBackupRules(androidRoot) {
  const xmlDir = path.join(androidRoot, 'app/src/main/res/xml');
  fs.mkdirSync(xmlDir, { recursive: true });
  fs.writeFileSync(
    path.join(xmlDir, 'caseops_data_extraction_rules.xml'),
    DATA_EXTRACTION_RULES_XML,
  );
  fs.writeFileSync(
    path.join(xmlDir, 'caseops_backup_rules.xml'),
    FULL_BACKUP_CONTENT_XML,
  );
}

function withAndroidSecurity(config) {
  config = withAndroidManifest(config, (mod) => {
    mod.modResults = projectAndroidSecurityManifest(mod.modResults);
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    (mod) => {
      writeAndroidBackupRules(mod.modRequest.platformProjectRoot);
      return mod;
    },
  ]);
}

module.exports = withAndroidSecurity;
module.exports.projectAndroidSecurityManifest = projectAndroidSecurityManifest;
module.exports.writeAndroidBackupRules = writeAndroidBackupRules;
module.exports.DATA_EXTRACTION_RULES_XML = DATA_EXTRACTION_RULES_XML;
module.exports.FULL_BACKUP_CONTENT_XML = FULL_BACKUP_CONTENT_XML;
