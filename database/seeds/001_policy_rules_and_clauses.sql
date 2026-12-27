-- Starr Health Claims Copilot — Seed 001: Policy Rule Versions (v1 & M7 v2)
INSERT INTO policy_rule_versions (version, effective_from, description, config)
VALUES
  (
    'v1',
    '2024-01-01',
    'Legacy adjudication rules (claims admitted before 2027-01-01)',
    '{"daycare_waives_room_rent": false, "non_network_copay_pct": 0, "copay_cap_pct": 30, "minor_non_payable_approve_pct": 2}'::jsonb
  ),
  (
    'v2',
    '2027-01-01',
    'M7 Change Request rules (claims admitted on or after 2027-01-01)',
    '{"daycare_waives_room_rent": true, "non_network_copay_pct": 15, "copay_cap_pct": 30, "minor_non_payable_approve_pct": 2}'::jsonb
  )
ON CONFLICT (version) DO NOTHING;

-- Representative core clauses imported from actual policy wordings
INSERT INTO policy_clauses (plan_code, document_name, clause_id, section_title, page_number, clause_text, version)
VALUES
  ('SMART', 'smart_policy_wording.pdf', '4.1', 'Limits — Room Rent Limit', 1, 'Room rent limit. Room rent is payable up to 1% of the sum insured per day for a normal room and 2% of the sum insured per day for ICU.', 'v1'),
  ('SMART', 'smart_policy_wording.pdf', '4.3', 'Limits — Cataract Sub-Limit', 1, 'Cataract sub-limit. Cataract surgery is paid up to INR 40,000 per eye, inclusive of all charges, after other deductions.', 'v1'),
  ('SMART', 'smart_policy_wording.pdf', '6.1', 'Cost Sharing — Co-payment', 1, 'A co-payment of 10% applies when the insured person is aged 61 or above at admission, after all other deductions and sub-limits.', 'v1'),
  ('FAMILY', 'family_policy_wording.pdf', '4.1', 'Limits — Room Rent Limit', 1, 'Room rent limit. Room rent is payable up to INR 6,000 per day for a normal room and INR 12,000 per day for ICU.', 'v1'),
  ('FAMILY', 'family_policy_wording.pdf', '4.3', 'Limits — Cataract Sub-Limit', 1, 'Cataract sub-limit. Cataract surgery is paid up to INR 35,000 per eye, inclusive of all charges, after other deductions.', 'v1'),
  ('FAMILY', 'family_policy_wording.pdf', '6.1', 'Cost Sharing — Co-payment', 1, 'No co-payment applies.', 'v1'),
  ('SENIOR', 'senior_policy_wording.pdf', '4.1', 'Limits — Room Rent Limit', 1, 'Room rent limit. Room rent is payable up to INR 5,000 per day for a normal room and INR 10,000 per day for ICU.', 'v1'),
  ('SENIOR', 'senior_policy_wording.pdf', '4.3', 'Limits — Cataract Sub-Limit', 1, 'Cataract sub-limit. Cataract surgery is paid up to INR 30,000 per eye, inclusive of all charges, after other deductions.', 'v1'),
  ('SENIOR', 'senior_policy_wording.pdf', '6.1', 'Cost Sharing — Co-payment', 1, 'A co-payment of 20% applies to every admissible claim, after all other deductions and sub-limits.', 'v1')
ON CONFLICT (plan_code, clause_id, version) DO NOTHING;
