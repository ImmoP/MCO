# Publication manifest — MCO sanitized research snapshot

This manifest describes the snapshot as it stands. It lists every file that differs from the
source tree, and the digest of every file that does not.

| Field | Value |
| --- | --- |
| Snapshot root | `E:/MCO-public` |
| Source | consolidated `main` tree, commit `4a90399` |
| Export method | `git archive main` (files only, no history) |
| Git history | absent by design (no `.git`) |
| Content files from source | 804 |
| Snapshot-only documents | 5 (`LICENSE`, `SANITIZATION.md`, `SECURITY.md`, `CITATION.cff`, this manifest) |
| Total bytes (all files) | 29748464 (28.4 MB) |
| Modified vs source | 142 |
| Added vs source | 4 (re-keyed TK-14 store envelopes) |
| Removed vs source | 4 (the original TK-14 store envelope names; their content survives under re-keyed names, listed below as `added`) |
| Byte-identical | 658 |

## Publication clearance (2026-12-03)

Final clearance for GitHub source publication. No application code, experiment, test or numerical
result was changed.

- `LICENSE` added (MIT) for MCO-owned contributions only. Third-party material is not relicensed.
- `license` set to `MIT` in the root and the five workspace manifests and in `package-lock.json`.
  All packages stay `private: true`; nothing is published to npm.
- E6 (Headroom Apache-2.0 `LICENSE` interpretation) and E8 (`@mco` npm scope) remain `nicht
  erteilt`. Neither is triggered: no Headroom-derived bytes are redistributed, and no npm
  publication occurs. `docs/planning/external-approvals.md` is left unedited as the historical
  record.
- Operator session-directory labels were normalised to the pseudonyms and neutral placeholders
  already used in the reports. Row order, counts and estimated savings are unchanged.

## Changed files

A `modified` file exists in both trees with different bytes; an `added` file is new here.
`SANITIZATION.md` explains why each class changed.

| Status | Path | SHA-256 |
| --- | --- | --- |
| modified | `README.md` | `8fa59c63475fd6596d269e18d5b9b9be333fe8581d2b5fb72eb05e1ee675b03b` |
| modified | `docs/development/e3-live-ab-run.md` | `38c2ceaf21db26bdb5b0f09634630a19590865d934e342721422e8a3b59e05ad` |
| modified | `docs/development/mco-preservation-2026-12-03.md` | `c721369441a13a4078ec4953857d4e8d0ad331712a785e768670fb7fd9812ab3` |
| modified | `docs/development/mco-programme-closure-2026-12-03.md` | `16ec99d2449422f2a22e4433a6d068c2946c6d306f0c7f2ee5ab9c4cc8086912` |
| modified | `docs/development/real-model-pilot-runbook.md` | `600494cc48b88e23f21c4e07a87c16e82c0968a4bc6786cd289a0f00c0f7ab67` |
| modified | `docs/development/subscription-route-readiness.md` | `a92f0658cc6ddacb4a3a1742f1acde1c827c812e8863e8b600804779cdb5e897` |
| modified | `docs/development/tk-05-acceptance.md` | `ad64a3b117ce28fe2065bf368b48c7f8368b44a24e0ea4551dc82241e6e12f10` |
| modified | `docs/development/tk-05-backend-contract.md` | `04a3a21fd5d312c77f82f402e592c7d06dd92feb217fb19fa7e604a96a5faff7` |
| modified | `docs/development/tk-05-review-response.md` | `62a2716ac313d7b2bc00788721187fce20b469392620ecd4b5bd2fa4ca9fb673` |
| modified | `docs/development/tk-06-implementation.md` | `df41aae0534f20faffbbb6fc5fe38f50bec2e9a2207cb428f97ed8ca6d973503` |
| modified | `docs/development/tk-06-report.md` | `68e050842cdb68d117987ace4b46cf5b71279d61cc15089098bcec2be9ab82bf` |
| modified | `docs/development/tk-07-implementation.md` | `274f35de894da40030dccde6de0e48d253f31954dd91edf2004c940dfeda234b` |
| modified | `docs/development/tk-07-token-measurement-runbook.md` | `a55a1a77417462e61da040c17d10766c7faf72ec39219ee5583424e98b5dfeb5` |
| modified | `docs/development/tk07-security-audit.md` | `a95ef0a0f223b56a38139a84538bf5bc0f6d1533006d5f56081ed23e8811adf3` |
| modified | `docs/development/tk11-omp-safe-mode.md` | `32d875c7f48faf6bafff0773f4758b03cefefd7db5127bc9d01a6930076a84e3` |
| modified | `docs/development/tk12-durable-store.md` | `a419e330fcaccfbb1dc5bd64e12ccf9671e8aa049529be50022895d044eee542` |
| modified | `docs/development/tk12-omp-native-contracts.md` | `806e4c69adf7d926423c471002cf70e9d7884eb39d69bfba09bd2ef105e7f2a3` |
| modified | `docs/development/tk12-omp-reference-adapter.md` | `f5da21fbc29cd7f8b35f79c8d09268c5ec21e49ce43e19c03648c390179ebebe` |
| modified | `docs/development/tk13-pi-native-acceptance.md` | `c4a7af85284c3699563449e12aba05244a34ac1fb6ba37eb5dc15d0df06e30ab` |
| modified | `docs/development/tk14-e3-11-autonomous-live-ab.md` | `6735c10fa06aa68bf1cc7b71b6727fb51176ca174c4403f05200bc471b4314f7` |
| modified | `docs/development/tk14-e3-12-autonomous-live-ab.md` | `6591f4e9723ab298cf934dff89fa3dd2900f8d4ed73a06077d6561c86fcdec45` |
| modified | `docs/development/tk14-e3-13-autonomous-live-ab.md` | `8b7fc4317efcea49133a5f538fb053b72a535218a4e0bd972ab49cb66c6d80f3` |
| modified | `docs/development/tk14-e3-14-autonomous-live-ab.md` | `899a31838d34e28eb97db1147e304aa95cd5e2ee0b1145d700c105bc676d4b26` |
| modified | `docs/development/tk14-minimax-native-provider-analysis.md` | `73cd2840e663277b8f8bee8145d5455bf1788194ccab844759641027bd4275af` |
| modified | `docs/development/tk14-post-e3-findings.md` | `35b7750c992409e79c178836919455ccf90b5e07f38253f1f6470a27cc8bd4a9` |
| modified | `docs/development/tk14-r10-controlled-context-replay.md` | `18cf2479fc83942b97e31f384160a96e4477dc8fcfcea17f32ee2449acd5e22b` |
| modified | `docs/development/tk14-r11-response-contract-audit.md` | `6730525ef520a9d1a010eba012e37f008c7f2d877f8fa690dd116011ceb8350d` |
| modified | `docs/development/tk14-r12-gateway-response-forensics.md` | `29fe428b3962ab408fcb6ea525ebbb4a3792bfbcf32a147f7693372b6bce0f76` |
| modified | `docs/development/tk14-r13-reproducibility-plan.md` | `4e8b422fe4194996535400cb0ccb27224f93b945831131784b0cfa67b06059d8` |
| modified | `docs/development/tk14-r14-autonomous-e2e-plan.md` | `fd896d178cd3019db288cca504845f188c92db5864abcf03eda6f974cc75d578` |
| modified | `docs/development/tk14-r17-omp-18220-qualification.md` | `3ef2f007e3f35b46021927f25a1551bbc60fc094abeea8b356c2678bcebcba4e` |
| modified | `docs/development/tk14-r21-pilot-readiness.md` | `44379d675b78212919bea5f3f33cdfd6c64e5f8095c44be3f915b6ac8908a2cd` |
| modified | `docs/development/tk14-r24-autonomous-effectiveness-report.md` | `4bd3b17394ce650d0fdd174d8f705bf3e0c7fc5bab85cfad968211a48f49b865` |
| modified | `docs/development/tk14-r24-autonomous-effectiveness-runbook.md` | `83a98b25061f741978ac6d31fe4059dc4f37ae75d239246a207ed52885d8160d` |
| modified | `docs/development/tk14-r24-budget-approval-request.md` | `b600cd6eb077ad6d04ceec81c61caec984f882ec804d3f48fcc11049db550250` |
| modified | `docs/development/tk14-r25-measurement-repair-report.md` | `97aa08837409213b97c84c4b5f96bc8c94c17fed58a19cd936c2787434811229` |
| modified | `docs/development/tk14-r25-recovery-report.md` | `a3fe986a7e087ffa71c7d800dbf3dbe5a44289188964a3e68603e8f41fe0a37f` |
| modified | `docs/development/tk14-r26-e3-budget-approval-request.md` | `278ea4e246c23918cde1c8d560585fff6a856b25b2b043fc8ffcf973851d6c08` |
| modified | `docs/development/tk14-r26-quality-audit-report.md` | `492a9d6047f7a5d278c5398336285160564d8511b3a2e18a3f11679c8c6dc13c` |
| modified | `docs/development/tk14-r27-e3-approval-request.md` | `97d71fb24d5eca493406c5df6a1f99e5cb6f1e3695a5804d5e308ed54434c4ee` |
| modified | `docs/development/tk14-r27-live-preflight.md` | `e092ec6b341a35e185afaa355259a4fcede5ea2a4c1a22269c08bf1d4e7581b2` |
| modified | `docs/development/tk14-r27-qf1-readiness-report.md` | `ad3308749d014d87f08193ea98d98d62b82dd1b48b4c96598f61f0c3e3c9fa59` |
| modified | `docs/development/tk14-r27-qf1-ts1-tailscale-gate-report.md` | `3804433807cb3a386af9ae50a1653220b6cf0e60bd66879efd69833ec9af966c` |
| modified | `docs/development/tk14-r27-readiness-report.md` | `785b9599da1bacad8aa56c626caf9435dffdb1247add8eb31abf1b0c693e91ba` |
| modified | `docs/development/tk14-r28-context-mode-architecture-comparison.md` | `90e4425c21a78f03177266b562597960a30cf214c6722ec751d2a5b6fffb7df6` |
| modified | `docs/development/tk14-r29-mco-v1-architecture.md` | `aab85ad2e8dd0464e7680386d4d6f7698e3131cb256c38aebc68a3a2b747835e` |
| modified | `docs/development/tk14-r29-mco-v1-report.md` | `f4be1624e4f687afa4169e67dbba3f4dc3b4e24b6cdc97d76f1d6e095d18b102` |
| modified | `docs/development/tk14-r3-live-run-plan.md` | `5e6e7a849612713b936bfa4ca73515df933563e6d0945d289c973328f8892b57` |
| modified | `docs/development/tk14-r30-abcd-benchmark-preparation.md` | `1917fda9f1d30d6aac35f85b1dd7d6e09669cab4f432b4d25507d8f4a2d50592` |
| modified | `docs/development/tk14-r31-a5-live-disposal.md` | `e30a6f126223be4b806fdcae9c0e22431320894a9359732b22eb3c188be4d665` |
| modified | `docs/development/tk14-r31-live-canary-plan.md` | `3cd70cd2f0cd29c6e01107d23b7c1b8dc9f757e3ba722aeb737ed1bd1963fb6d` |
| modified | `docs/development/tk14-r32-beta-readiness-decision.md` | `d16e9cee1eb919ac75af2386b370183acd827166e28ae90051720ea3edb2c2fa` |
| modified | `docs/development/tk14-r33-v1-local-beta.md` | `3c7c4d04631e290db346f939a7bfdbb0d463e383b7d9794e4693811edd0013c1` |
| modified | `docs/development/tk14-r34-beta-path-and-store-limit.md` | `6a2bf633c89cbfcb414c5b83fdb73e10e0592cde23f6b8dddfab21514417ddac` |
| modified | `docs/development/tk14-r35-local-beta.md` | `9902db59176a9ed9baf161918d0cd16f44046d748c57f3fbfe91452549dc8018` |
| modified | `docs/development/tk14-r36-live-tool-calling.md` | `0e8acb289d7fd05e728d5eb9ea9ed7df906fdbc351447f13b69ec54ff9e1bc78` |
| modified | `docs/development/tk14-r38-http429-analysis.md` | `dd28cce9552ee2668059e03774a2c3138280887cb5a57a7dfb05f27dd9eba47c` |
| modified | `docs/development/tk14-r38-release-gating.md` | `a363cf7743220f7c1f316c906d9313ca0b86ab6a0da6f49e1fd34b032ec9ed47` |
| modified | `docs/development/tk14-r38-v2-http503-analysis.md` | `68d60ee10ff44127cfd1c994e5cf0db0da7855185bf860e1f0059015b91c93fb` |
| modified | `docs/development/tk14-r38-v2-release.md` | `c862733e23852c703604902fca1ece4190902fe89397a41dd2cd642832c57ae5` |
| modified | `docs/development/tk14-r4-live-task-wiring.md` | `889de42e39b543ad913525896c6632c9b9c825cc7a9d82a8a4079d6a36cae375` |
| modified | `docs/development/tk14-r40-offline-diagnosis-report.md` | `d95163d57823179249ba064dcda17560897575ab51f504814622f6eafba0ffec` |
| modified | `docs/development/tk14-r44-live-benchmark-preparation.md` | `ce6b14ea2c8840e894812c274e2e3b13a171f5d36ec34baaef28600303c853cc` |
| modified | `docs/development/tk14-r45-live-benchmark-preparation.md` | `8c5f9ccd8568b63ca68733d40f053c6e848d0739ced3dc693f23d09986dafae1` |
| modified | `docs/development/tk14-r46-diagnosis-and-preparation.md` | `6c32601c591295012051fb2d04fa5fab2d281a4fd3f9c2f9a5a0d5e0a97e3f0d` |
| modified | `docs/development/tk14-r5-live-abort-diagnosis.md` | `38a39a8c2e28af37ad9c260f852e9aaadcab456e865ab3d3097c8141359a17a0` |
| modified | `docs/development/tk14-r9-omp-18203-qualification.md` | `2a48bdb27a17690560140f635a90aa19cb8cfb486c8c3bcad590a1e29c35611e` |
| modified | `docs/development/tk14-s2-1-disposal-accounting-report.md` | `475cef9a46d274123e93ca05d6d5cc302de637baf91a7914a5838f2a538bd70a` |
| modified | `docs/development/tk19-reversible-read-offload.md` | `fb8f683647a3acac0a74be0d389127826cf78389c95ebfe61601e89e4b2b8cc9` |
| modified | `docs/development/tk20-query-aware-offload.md` | `3a4b2752dabf13cc58b904eaa8f2387ab2fa7eb77ef4e8a9bbe411aaf218aba9` |
| modified | `docs/integration/tranche1-manifest.md` | `72c6cc8d756d80ba3f9454849018c4b349003c52647df470dda5e8c3d0ff08d0` |
| modified | `docs/integration/tranche1.md` | `15d91ad4bc6707ce7700d3cfbc7d2354169f31f20568146a26747ab91c333e18` |
| modified | `docs/planning/benchmark-proposal.md` | `85f82a47b7959badf3b6683fe0eff72bc7e09b80a55eda7b082600f535d6826f` |
| modified | `docs/planning/decision-intake.md` | `32c759442c0712fa4d66a8d2e09e8f31f73d0317a7d9096cd541af96843a7862` |
| modified | `docs/planning/draft-03-kompressionskern.md` | `9b9a7cb02cc9fcdc077f91c48a5002e1d588c9f7225cd9cd71009ab32158ea5b` |
| modified | `docs/planning/draft-05-laufzeit-storage-ci.md` | `2bb6a994a7ec8289631bb66f2c0fa93cbe097db5e3f430c259ebdd70395aaaf1` |
| modified | `docs/planning/external-approvals.md` | `92ec704fd7851f0b0e286063eca5aa971cd4cf88ea811b587cf063a77afb40ce` |
| modified | `docs/planning/frontier-proposals.md` | `af1c0f5e8f55e86e5782c49673cbe0f23362247ecf30a67a8b9b96943c0cfe97` |
| modified | `docs/research/01-environment.md` | `102292f18994366ef7459d09bc2a1de119318b3f7d94dc524f4d56c4d44f1248` |
| modified | `docs/research/03-integration-surfaces.md` | `955ae16038405732b2acb1b3785071d9d522242ee1d4d934e55a5704e47e75dc` |
| modified | `docs/research/05-cost-measurement.md` | `ed27c4acc2130ee8c4ed78452265dd8cf2d1aee03fbf50595daf5a955d3aa134` |
| modified | `docs/research/06-agent-hook-contracts.md` | `7e4996e89d059f512f6eb37cac489034f6dcfa0f6c31eae9b7839a5cd7170232` |
| modified | `docs/research/07-pi-lauffaehigkeit.md` | `3bfdfb9e9f53b3d59b983cfe4a07fb2371306df6ddbef7e3d747878c684c0331` |
| modified | `docs/research/mco-closure/MCO_ARCH_REASSESSMENT.md` | `10f1995ea2046b421733c9ca7ca83b35c59c84737a2ec66bc73576e80e267bab` |
| modified | `docs/research/mco-closure/README.md` | `30f8839fea0bbab94060a1b5caa26c3627ff3ebd2ea376afd6f1643daf9c3f8f` |
| modified | `docs/research/mco-closure/tk21/TK21-REPORT.md` | `2523f65d010deee4cfb2d82722278483cf247c36d5118d8f27f80d3c7523e316` |
| modified | `docs/research/mco-closure/tk21/analysis.json` | `c9cb127b0693f20a30e57b3d2e7225457c61a367a49608beb163fba97cde6add` |
| modified | `docs/research/mco-closure/tk21/evidence.json` | `361c6a23c8d4a56fd71ed6a126d4716569f3af8c9b26d738c414e1bbce588023` |
| modified | `docs/research/mco-closure/tk21/final.json` | `4faa6059ca522415e3a5f1b7f160076b3d82b77efc056e1b6d2a4f7a6312a4c3` |
| modified | `docs/research/mco-closure/tk21/sessions.json` | `9745c26aaf81b5183e41d5e0ed076ace6028ddabcc38ce4ae1e2ac9cec2ab7f6` |
| modified | `docs/research/mco-closure/tk22/TK22-REPORT.md` | `57fc9dc45e5bea9d02710e0610c9afb220d921792670490731a71b6913aeb04c` |
| modified | `docs/spec/mco-mvp-spec.md` | `0d4ddbe1e779fa27f44d8f303746362aa9dd03bea95c593655102fe7b3c3f3d1` |
| modified | `docs/spec/spec-audit.md` | `4d7af04c8ca618686dca9f860ec6803ecd23183510246613d9dc33667a8e15f0` |
| modified | `fixtures/tk07/log-build/11-git-log.txt` | `482faf41bcfa3cf0b45cfd555761501ce5fd1f7ea4e1ef6b9ed180ab127da6b2` |
| modified | `fixtures/tk07/manifest.json` | `308c69fc0801a9be2226997d6b127b9fecbfc06e229b1b4c23e6918a2607c53d` |
| modified | `fixtures/tk07/protected/05-commit-ids.txt` | `482faf41bcfa3cf0b45cfd555761501ce5fd1f7ea4e1ef6b9ed180ab127da6b2` |
| modified | `fixtures/tk14/e3-mco-arm-session.jsonl` | `699ee2596f647f6a7c47382e5149da2d8d260c86d34c58d7fa248212e729d3b5` |
| modified | `fixtures/tk14/e3-restore-reference.json` | `7ebf4e75158a78ee190a8da9f30bc249da0d1380a46a09ebf35adb3034ae9a8c` |
| modified | `fixtures/tk14/e3-store/2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5.json` | `3cef446bd4851c315e2d6028783e4673ddd12d93551a4b0c1c622d8d8abd740f` |
| modified | `package-lock.json` | `af689e0fe5552d6e98d66b835c5c1b05ac36eddd4d3d630aae7465a1a14eae2f` |
| modified | `package.json` | `09dc8c8f05119ec534c412f4c71daaabaf4715ee4796886b0b0647bf4f0cc07c` |
| modified | `packages/mco-adapter-omp/package.json` | `3727bfb87000aaf7a4e0651ed84d45359740fd4769fd76bb133e5b3ccef71683` |
| modified | `packages/mco-adapter-pi/package.json` | `3396068a6c26270fbb8b8baa79edcc8f0c096b67d4323d66db2efa161e5a90d1` |
| modified | `packages/mco-benchmarks/package.json` | `412a234d03513d15c6ee9b513776474f4b8958a4ce69553293ec504488f84014` |
| modified | `packages/mco-config/package.json` | `78246355f89313c38487198426ba362ed0bc7c54e72f89ec0fd7aa5d217a840f` |
| modified | `packages/mco-core/package.json` | `a90f8f42342efbb158d3469d4c2b76206d96b0055fc4bb67f9563bf21aad89af` |
| added | `fixtures/tk14/e3-store/2e8816090bdce2ebe778cf2fcee29f571079c1f4a9ff36f5106ba0a4b604d5a4.json` | `567ed8544e1c721c4895f659da18fd3dd0980e81d0f3fd0a8d390d680d16c3f8` |
| added | `fixtures/tk14/e3-store/63e0d858d791fc4826e84102c619a06452c09c353339f8f97e16bc87c1ee9442.json` | `487e90f671ab7696510c0df7ade49b99d2e7b3b4ed23e62f8ee543a729672384` |
| added | `fixtures/tk14/e3-store/9ae1319ca955e851f68f1c10dc27dc164e2b49b60c74d8a14a4485981f59fe58.json` | `403308f11a7a1fa73eecf57ddf6af511d39baa4864278bdc162eea723546d0bf` |
| added | `fixtures/tk14/e3-store/e4a53a14a07b35aa68916b7443981a39afc68603232627df4cc2fb75a6e9cb02.json` | `c1abf01ad69ee0d0e1d91292908b3f6ed54e6127d2835b557c151a45b408f25c` |
| modified | `packages/mco-adapter-omp/test/phase6-test-log-compression.test.mjs` | `cc2122b7eb8bddafbcaf610cfc854fb8ea2c686aeb38d613bfb47070d3cdd625` |
| modified | `packages/mco-adapter-omp/test/tk14-arm-trace.test.mjs` | `1c85ceb596df0570e004416573270e1899af857b31e493e9b8b5800af0ddb19e` |
| modified | `packages/mco-adapter-omp/test/tk14-compression-negative.test.mjs` | `1fdac4df6269c4bfba716c55008d72d69a79bcecbb179c48dbc3b609f8d9d639` |
| modified | `packages/mco-adapter-omp/test/tk14-controlled-context-replay.test.mjs` | `29c6e4cf9749f99622efdce3ff483496cd7dcdbd3dd8e01d8ad7a4c8d9179830` |
| modified | `packages/mco-adapter-omp/test/tk14-live-pilot-gate.test.mjs` | `0d70988335d1be55295336dc5b9fed590985b4f4ef4f5fa7c517ddddefac0083` |
| modified | `packages/mco-adapter-omp/test/tk14-r13-reproducibility.test.mjs` | `4a9e1df26750f9c393059f82cefdcec6ac2702b788a446bf00217fa9aafc411a` |
| modified | `packages/mco-adapter-omp/test/tk14-r14-autonomous.test.mjs` | `08e9671229c2629ec7dceedd46ac0e96d6cecef6366d345e94bb8d53fdcdedc6` |
| modified | `packages/mco-adapter-omp/test/tk14-restore-reference.test.mjs` | `7488986c226fe97f178983c0657c49fe684f7f72717a36814e89c1bee6654d90` |
| modified | `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs` | `529a6a36ab0605b58e7bb276d0bb02b4b088f7664f949ae23f89f9ade79605ac` |
| modified | `packages/mco-core/test/tk07-benchmark-gates.test.mjs` | `ea315922f674153e0bc1e6e1cdfdee6bf227a2cfe42f5e21cfee5218a7184b60` |
| modified | `scripts/build-tk07-fixtures.mjs` | `a2c37e2f804ae714276f494ae72dfd536b4988e3214a472430e51504412077b5` |
| modified | `scripts/real-model-pilot.mjs` | `81683c689b7119733c533157b8fa84e6232a85946f7638f53a4e222ff0620794` |
| modified | `scripts/tk14-controlled-context-replay.mjs` | `fc21cf83e3030990a327d403b0fd6b564f9f9e3c8639d421db8eb06b4a949251` |
| modified | `scripts/tk14-r13-reproducibility.mjs` | `0b77409001c8c042ef22bc0abdd0c9f31666bc16bf79c7ded55df652683a979e` |
| modified | `scripts/tk14-r15-controlled-run.mjs` | `972039acc731a41d053c9e976518fe521ce64461fa0f23bd4e4da7f619621e7b` |
| modified | `scripts/tk14-r27-qf1-readiness.mjs` | `57482d3f61805f18e50d4a0b87c966b2545266d508b64d57ec2d5d3dbb8cabcd` |
| modified | `scripts/tk14-r27-qf1-ts1-readiness.mjs` | `949d3c9aeb978f6b6f5f48b1f4e7e56e49808a3f48015cac280b351140949106` |
| modified | `scripts/tk14-r29-offline-compare.mjs` | `789e8d63fe8364b8a7d51f265b6f7d305221efb1468994ba79bfcf4628c90aab` |
| modified | `scripts/tk14-r29-snapshot.mjs` | `945ec16aaf4b0ba42680866a82d23320d0f169df4dbc4a121713f0753fe49493` |
| modified | `scripts/tk14-r30-protocol.mjs` | `67036184af6d757735489db3ad0cd8068838797ba384b789acf7a0e23f2043c5` |
| modified | `scripts/tk14-r31-a5-live.mjs` | `db8710443b3dc70f6b8e5b2e14a8570fe85cb1ab898404150efcd4fed99a808f` |
| modified | `scripts/tk14-r36-model-identity.mjs` | `b5e8aed2ebbefa0561601c1fee3165588f7b878acb50c2ff051350ff990734e5` |
| modified | `scripts/tk14-r36-readiness.mjs` | `09ac1ba86d15d3dc0ab3cea660d6e1c77f80aef19c4062cab8987747e758ca0f` |
| modified | `scripts/tk14-r37-live.mjs` | `5318c61635e686f89761e956fb99618d5d60c05cab9cef16cee1ec2bc1a73fed` |
| modified | `scripts/tk14-r37-readiness.mjs` | `2e83cb9c4667f34bee954def30aeaba3f01c79f2cf17018edbdb0b44f7045981` |
| modified | `scripts/tk14-r38-live.mjs` | `debce93a21355cb5caee1723c4f72ab06e49f4a4f4cebeb3f871f65ddbbaa0f3` |
| modified | `scripts/tk19-build-bundle.mjs` | `6bcb7a8c66f951507a33259cde5f122e48d8e6c9b4a9763417c3d1c7ce146cda` |
| modified | `scripts/tk19-offload-corpus-replay.mjs` | `7e3601d5e93614eb17dbc9dfd0d77fec16d01344aeab641d3d0874fff119a78e` |
| modified | `scripts/tk20-offline-gate.mjs` | `3730d23ab62e757fd76982486f91e1482f5ebe65a7b3329c003c06d9a058ee96` |
| modified | `test/tk14-r27-qf1-ts1-tailscale-gate.test.mjs` | `64e7795763b6d08318f003fbda3ba33d89b416c6fef42c8ff2ae7dd9a17df311` |
| modified | `test/tk14-r27-readiness.test.mjs` | `f4cb5b38efd8f4199da916f046cb02680cb4540ee34ec8c8d8c2ceca639327b2` |
| modified | `test/tk14-r29-offline-compare.test.mjs` | `9631da64f364fbcaba51c468fff819aee55fb27ab4eadd361b2e49f17744c8fd` |
| modified | `test/tk14-r31-canary.test.mjs` | `ab5543979989fe530a60ed650eeec59e81bb67150ea86bc9d76163e5deea534e` |
| modified | `test/tk14-r36-tool-calling.test.mjs` | `27b8124350723c1660bbff5370f84f187bee14f8ddd3201799314c3c5cd0f87b` |
| modified | `.gitattributes` | `5548474f3cf58db01d305c24859cec52f37930773c93b165e550bbb7f5a2fa55` |
| modified | `.gitignore` | `65ff8f11124b0be59ccb3d7bb98b6399580a483b2e399da6ce9ff547aa4fd73a` |
| snapshot-only | `CITATION.cff` | `756cf2c9e33295cd14786fe5a4cd374914127ac3fe2864a38d2a6f5bad68e19c` |
| snapshot-only | `SECURITY.md` | `be0a56ca152d00ebf7b3f5beb4a370fac1d1b4d10621869dac6fd76171f33850` |
| snapshot-only | `LICENSE` | `67fda449b744d14590d0d8e1d21d774c992c25a38947cfc03f1ca85a76666aa3` |
| snapshot-only | `SANITIZATION.md` | `5f700f38950e9ba958abab5ec8655580e1bb00692942ef3a7e337e763eebe614` |

## Removed relative to the source tree

These four are the *old* filenames of the re-keyed TK-14 store envelopes. The same payloads are
present under new keys, listed above as `added`.

- `.runtime/r40/live-runs/0c057f863139ad49abfcb0d38fb66866e9dc03caff6d0b38f850b53db3e224ce.json`
- `.runtime/r40/live-runs/37d123420e4106fbe21e6d973dde1561775d850abdd3bd0a874cfece4100cca4.json`
- `.runtime/r40/live-runs/e569b0972f54e84aacd8d7b8c73ac4b271e150c04232152579657ac42e5204d6.json`
- `.runtime/r40/live-runs/fe8f86eee78cf37c8f5f7ea868f3a3d1d0dec32ec6c9ed364e2f4e58fb219387.json`
- `.runtime/r44/live-runs/8c2de70146d6b1c6646ce014560aef0dfb9e8bb5dbd7deb1378618e3eb1f9617.json`
- `.runtime/r44/live-runs/ac4ea72003a854d8be768c0542449a070d312430b7a9a8f8337f778a81ad33ad.json`
- `.runtime/r44/live-runs/b113dc30994f6fdd40ddea20689bd3f18ac4ac4af620b90651d554296820ee06.json`
- `.runtime/r44/live-runs/b300292c13689ab3505ce7b8b7be57c2f538827c3676eef62bbcd378325212b3.json`
- `.runtime/r45/live-runs/0131cad3076381aecb15bf06ddc970fc2e4e78a60d6b9f4141d2e4a5cf9ee540.json`
- `.runtime/r45/live-runs/67dcf0650112e8555b1e65ecc36d0d58115ad47f135d5037086401a0e8d1cabc.json`
- `.runtime/r45/live-runs/6b163f628db35bce1f500af6d7d9846f0a276f8f6f32ed9e66d5a09d2d88e481.json`
- `.runtime/r45/live-runs/74541a44f4fe39898ad627c1aaed88beaa03cf6fcb11c57d311fce8f33b24e35.json`
- `.runtime/r45/live-runs/8cb3abf3d500b456cff2da891ae05327f781d617051930677f313129abcb51b7.json`
- `.runtime/r45/live-runs/de1d59f4c4f60d572c50ab5e68c274df600ef753c65a3acd38f01d04e67852c3.json`
- `.runtime/r45/live-runs/e7b5caec5859a0b38c0657ff50fd4b393560be441c2e8798e2346dcb8f952b23.json`
- `.runtime/r45/live-runs/ed23e865e29b70808d832218bc6160d7e0ede0972f763b1a37b3f14c1726c5e5.json`
- `.runtime/r46/live-runs/49632411a8f516db8ed3dcdfab7828b753efa494781200b6ebc9679f30bcb192.json`
- `.runtime/r46/live-runs/5b7fd2602fc9ddee1a858cc57fe4306034622edb54f2e246a1dcc013c19a86ae.json`
- `.runtime/r46/live-runs/c4afbe45b08361401aa1c0384562511a730f9b1a4483a7389a6c6ba2c2a5fa8b.json`
- `.runtime/r46/live-runs/e19f6ae0f0e484a2ad8dbcd74d21c1e8b36848cc64dcd088fc5a2602b1a7e1ae.json`
- `fixtures/tk14/e3-store/0a36e34ebadfbe070c32044625f6767fb39a8f77f7a67cdc35b8cdd174583932.json`
- `fixtures/tk14/e3-store/15162e5cd71f0cc7ece5b6f9cba1541f2a56dfe774f7f06495f03d3892d38486.json`
- `fixtures/tk14/e3-store/8a41dad26e7cda7c4fa5bc18e50855b83cef5d82df0181e344f4bcf864a80bfb.json`
- `fixtures/tk14/e3-store/b3737bdefa954acf44c1fe921f775a0b857c6175e16e1fa3086ffd13086527b8.json`
- `node_modules/.package-lock.json`
- `node_modules/@mco/adapter-omp/package.json`
- `node_modules/@mco/adapter-omp/src/index.cjs`
- `node_modules/@mco/adapter-omp/src/index.js`
- `node_modules/@mco/adapter-omp/src/mco-extension.js`
- `node_modules/@mco/adapter-omp/src/phase8-output-compression.js`
- `node_modules/@mco/adapter-omp/src/test-log-compression.js`
- `node_modules/@mco/adapter-omp/src/tk11-safe-mode.js`
- `node_modules/@mco/adapter-omp/src/tk12-durable-store.js`
- `node_modules/@mco/adapter-omp/src/tk12-laboratory-authority.js`
- `node_modules/@mco/adapter-omp/src/tk12-local-beta-authority.js`
- `node_modules/@mco/adapter-omp/src/tk12-omp-extension.js`
- `node_modules/@mco/adapter-omp/src/tk12-platform-report.js`
- `node_modules/@mco/adapter-omp/src/tk12-reference-adapter.js`
- `node_modules/@mco/adapter-omp/src/tk12-release-gate.js`
- `node_modules/@mco/adapter-omp/src/tk12-restore-probe.js`
- `node_modules/@mco/adapter-omp/src/tk14-aggregate-diagnostic.js`
- `node_modules/@mco/adapter-omp/src/tk14-compression-diagnosis.js`
- `node_modules/@mco/adapter-omp/src/tk14-local-beta-entry.js`
- `node_modules/@mco/adapter-omp/src/tk14-mco-v1.js`
- `node_modules/@mco/adapter-omp/src/tk14-measurement-snapshot.js`
- `node_modules/@mco/adapter-omp/src/tk14-restore-binding.js`
- `node_modules/@mco/adapter-omp/src/tk14-runtime-pin.js`
- `node_modules/@mco/adapter-omp/src/tk14-selective-compression.js`
- `node_modules/@mco/adapter-omp/src/tk14-task-aggregate.js`
- `node_modules/@mco/adapter-omp/src/tk14-tool-result-bytes.js`
- `node_modules/@mco/adapter-omp/src/tk14-v1-beta-entry.js`
- `node_modules/@mco/adapter-omp/src/tk14-v1-runtime-switch.js`
- `node_modules/@mco/adapter-omp/src/tk15-benchmark-transport.js`
- `node_modules/@mco/adapter-omp/src/tk16-tool-call-optimizer.js`
- `node_modules/@mco/adapter-omp/src/tk17-tool-router.js`
- `node_modules/@mco/adapter-omp/src/tk18-read-argument-guard.js`
- `node_modules/@mco/adapter-omp/src/tk19-offload.js`
- `node_modules/@mco/adapter-omp/test/adapter-omp.test.mjs`
- `node_modules/@mco/adapter-omp/test/fixtures/omp-19.4.1-events.mjs`
- `node_modules/@mco/adapter-omp/test/mco-extension.test.mjs`
- `node_modules/@mco/adapter-omp/test/phase6-test-log-compression.test.mjs`
- `node_modules/@mco/adapter-omp/test/phase8-output-compression.test.mjs`
- `node_modules/@mco/adapter-omp/test/session-metrics.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk11-evidence-cli.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk11-native-pilot.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk11-safe-mode.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-durable-store.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-final-gate-lifecycle.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-laboratory-authority.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-native-contracts.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-native-pilot.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-native-platform-runbook.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-omp-extension.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-omp-host-integration.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-path-trust.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-platform-report.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-reference-adapter.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-release-gate.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-restore-abort.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-restore-probe.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-shutdown-completion.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-store-isolation-binding.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk12-store-isolation.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-abort-usage.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-acceptance-wall-time.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-arm-budget.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-arm-trace.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-artifact-completeness.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-compression-diagnosis.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-compression-negative.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-controlled-context-replay.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-e3-preflight.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-effectiveness-analysis.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-egress-budget.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-evidence-loss.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-http-response.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-live-pilot-gate.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-multi-original-restore.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r13-reproducibility.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r14-autonomous.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r29-mco-v1.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r33-v1-beta.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r4-cli.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r4-task-set.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r41-measurement-window.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r43-selective-compression.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r45-task-aggregate.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r47-aggregate-bypass.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-r8-acceptances.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-readiness-proof.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-real-model-pilot.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-response-contract.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-restore-reference.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-subscription-route.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-tool-call-probe.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk14-tool-result-bytes.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk15-benchmark-transport.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk16-tool-call-optimizer.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk17-tool-router.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk18-read-argument-guard.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk19-host-shapes.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk19-offload.test.mjs`
- `node_modules/@mco/adapter-omp/test/tk20-query-aware-offload.test.mjs`
- `node_modules/@mco/adapter-pi/package.json`
- `node_modules/@mco/adapter-pi/src/index.cjs`
- `node_modules/@mco/adapter-pi/src/index.js`
- `node_modules/@mco/adapter-pi/test/adapter-pi.test.mjs`
- `node_modules/@mco/adapter-pi/test/native-pi.test.mjs`
- `node_modules/@mco/benchmarks/package.json`
- `node_modules/@mco/benchmarks/src/agent-contracts.js`
- `node_modules/@mco/benchmarks/src/index.js`
- `node_modules/@mco/benchmarks/src/loopback-mock.js`
- `node_modules/@mco/benchmarks/test/agent-contracts.test.mjs`
- `node_modules/@mco/benchmarks/test/benchmarks.test.mjs`
- `node_modules/@mco/config/package.json`
- `node_modules/@mco/config/src/index.js`
- `node_modules/@mco/config/test/config.test.mjs`
- `node_modules/@mco/core/package.json`
- `node_modules/@mco/core/src/compression/ansi-sgr.js`
- `node_modules/@mco/core/src/compression/contracts.js`
- `node_modules/@mco/core/src/compression/dispatcher.js`
- `node_modules/@mco/core/src/compression/index.js`
- `node_modules/@mco/core/src/compression/orchestration.js`
- `node_modules/@mco/core/src/compression/registry.js`
- `node_modules/@mco/core/src/compression/strategies/dense-lines.js`
- `node_modules/@mco/core/src/compression/strategies/diff.js`
- `node_modules/@mco/core/src/compression/strategies/index.js`
- `node_modules/@mco/core/src/compression/strategies/json-array.js`
- `node_modules/@mco/core/src/compression/strategies/line-rules.js`
- `node_modules/@mco/core/src/compression/strategies/lines.js`
- `node_modules/@mco/core/src/compression/strategies/log-build.js`
- `node_modules/@mco/core/src/compression/strategies/search-result.js`
- `node_modules/@mco/core/src/compression/strategies/set-b.js`
- `node_modules/@mco/core/src/compression/strategies/tabular-config.js`
- `node_modules/@mco/core/src/core-e2e.js`
- `node_modules/@mco/core/src/index.js`
- `node_modules/@mco/core/src/integration.js`
- `node_modules/@mco/core/src/platform-home.js`
- `node_modules/@mco/core/src/redaction/bytes.js`
- `node_modules/@mco/core/src/redaction/detect.js`
- `node_modules/@mco/core/src/redaction/errors.js`
- `node_modules/@mco/core/src/redaction/index.js`
- `node_modules/@mco/core/src/redaction/json-dependency-context.js`
- `node_modules/@mco/core/src/redaction/json-structure.js`
- `node_modules/@mco/core/src/redaction/patterns.js`
- `node_modules/@mco/core/src/redaction/pem-scanner.js`
- `node_modules/@mco/core/src/redaction/preview.js`
- `node_modules/@mco/core/src/redaction/redact.js`
- `node_modules/@mco/core/src/redaction/store-redaction.js`
- `node_modules/@mco/core/src/selection/chunker.js`
- `node_modules/@mco/core/src/selection/index.js`
- `node_modules/@mco/core/src/selection/salience.js`
- `node_modules/@mco/core/src/selection/selector.js`
- `node_modules/@mco/core/src/store-backends.js`
- `node_modules/@mco/core/src/store-paths.js`
- `node_modules/@mco/core/src/store/backends/tk03.js`
- `node_modules/@mco/core/src/store/contract.js`
- `node_modules/@mco/core/src/store/errors.js`
- `node_modules/@mco/core/src/store/index.js`
- `node_modules/@mco/core/src/store/journal.js`
- `node_modules/@mco/core/src/store/lock.js`
- `node_modules/@mco/core/src/store/loss.js`
- `node_modules/@mco/core/src/store/meta.js`
- `node_modules/@mco/core/src/store/ref.js`
- `node_modules/@mco/core/src/store/seam.js`
- `node_modules/@mco/core/test/compression-failsafe.test.mjs`
- `node_modules/@mco/core/test/compression-integration.test.mjs`
- `node_modules/@mco/core/test/compression.test.mjs`
- `node_modules/@mco/core/test/core.test.mjs`
- `node_modules/@mco/core/test/escaped-json-credentials.test.mjs`
- `node_modules/@mco/core/test/escaped-json-json-integrity.test.mjs`
- `node_modules/@mco/core/test/integration.test.mjs`
- `node_modules/@mco/core/test/issue-44-stacked-verification.test.mjs`
- `node_modules/@mco/core/test/issue-46-stacked-security.test.mjs`
- `node_modules/@mco/core/test/pem-incomplete-security.test.mjs`
- `node_modules/@mco/core/test/redaction-dependency-context.test.mjs`
- `node_modules/@mco/core/test/redaction.test.mjs`
- `node_modules/@mco/core/test/sec49-sec50-container-refusal.test.mjs`
- `node_modules/@mco/core/test/sec49-sec50-stacked-e2e.test.mjs`
- `node_modules/@mco/core/test/store-backends.test.mjs`
- `node_modules/@mco/core/test/store-contract.test.mjs`
- `node_modules/@mco/core/test/store-integration.test.mjs`
- `node_modules/@mco/core/test/store-security-round2.test.mjs`
- `node_modules/@mco/core/test/store-security-round3.test.mjs`
- `node_modules/@mco/core/test/store-session-isolation.test.mjs`
- `node_modules/@mco/core/test/store.test.mjs`
- `node_modules/@mco/core/test/tk07-benchmark-gates.test.mjs`
- `node_modules/@mco/core/test/tk07-benchmark.test.mjs`
- `node_modules/@mco/core/test/tk07-compressors.test.mjs`
- `node_modules/@mco/core/test/tk09-core-e2e.test.mjs`
- `node_modules/@mco/core/test/tk10-compressors.test.mjs`
- `node_modules/@mco/core/test/tk12-c5-redacted-pipeline.test.mjs`
- `node_modules/@mco/core/test/tk12-c5-security-corrections.test.mjs`
- `node_modules/@mco/core/test/tk14-benchmark.test.mjs`
- `node_modules/@mco/core/test/tk14-r29-selection.test.mjs`

## Byte-identical files

Every file below is byte-for-byte the source `main` tree file.

| Path | SHA-256 |
| --- | --- |
| `.github/workflows/ci.yml` | `690281885e87a8d979a795e1fb8b389ef17977b4c9b19a63a75d9e18e3d71e7e` |
| `docs/development/e3-preflight-report.md` | `e00e09d31069e9bbfe5ffb3f502012a7a6f3454ff3763b3d54a7cd7507b1d067` |
| `docs/development/mco-transition-report.md` | `45ff0edfcd758c4b1fcca56804b3f67fb5ca3923712dfebf2fa7d62f5359a85a` |
| `docs/development/phase7b-unified-extension.md` | `fd368e86a78449c64329347635e449c912ef6559811394f99a7df9c315b7ce6b` |
| `docs/development/sec-49-50-handover.md` | `f450ef09d08a1919a54aa8cde5f4e37ada49a25f723fe6d257b51e9319fdbeac` |
| `docs/development/tk-01-acceptance.md` | `4c3e0b55f3e9551bbba88fadb2de39ac4bee13d91b21b22208bb7cb601bf30c4` |
| `docs/development/tk-07-benchmark-report.json` | `7598947cdafe5d090bffda2f9b32cc73ada6246200975e544f2e57ea4bdaed17` |
| `docs/development/tk-07-benchmark-report.md` | `6ff44823df5a68713020a4cfd0aa3b7590952554623accc1352a8603533daabb` |
| `docs/development/tk-07-independent-holdout-plan.md` | `0d7f18faa3d80ffbe117a1b24b8cc8e66327545cd287a758e8d0cdf131189247` |
| `docs/development/tk-07-token-benchmark.json` | `684beb11372d2ab2cc23ee8075cb644d965befb1579e05070a9a35e082348a04` |
| `docs/development/tk-07-token-benchmark.md` | `5c77304248265a7495a701f478c2429f50ce5a587796eb549b383c1268d8bc93` |
| `docs/development/tk-09-windows-e2e.md` | `0aa6c90327738e2fbd68a506f4a4ccae149eb0fa64a6a624b544cb6c72b16f01` |
| `docs/development/tk-10-admissibility.md` | `8702273c6e5abe71311f2bf91758c7e88a56ebe9249ae8536eeeceeba990c06c` |
| `docs/development/tk-14-benchmark.json` | `7d69d028246f23a03416ef61fa6f34f147d6ef1cafede4abbed30b27820e1c4b` |
| `docs/development/tk-14-benchmark.md` | `d8062428c3f04c9ac7f90880bde3d3b7c36aaa392cd94f009eda70187af8f381` |
| `docs/development/tk-14-consolidated-report.md` | `3ecd79caf7e26342d68b80a54e95bef91719b57e14e3d74fd01853ca9de77991` |
| `docs/development/tk-14-implementation.md` | `5cf8fe8c81f2929022ad32f5b05ed74df215b7412f03685c30b50baca54b9dae` |
| `docs/development/tk12-native-platform-runbook.md` | `17ff75a629aeb91d2207409241566b5a43b4f6a595601e92cf3265905375d7a6` |
| `docs/development/tk12-native-restore-acceptance.md` | `9ee3b6d9035e993bf13ece4b3a811982e5b0a94b479b770daa8f59b4157ac115` |
| `docs/development/tk12-release-gate-contract.md` | `fccb6c2e3581a00029c66903bdca7e9180db23238416f70bf9447f6e86fa970f` |
| `docs/development/tk14-e3-11-live-preflight.md` | `913adc23a9af0dab952044301c75610be9aed1d78b08df45de6a067c118936c2` |
| `docs/development/tk14-r15-autonomous-egress-control.md` | `cbfc8b1bdd62fe7788d74dfe374246389a4ab01ec8c9d859f7501f1742d3c43c` |
| `docs/development/tk14-r18-autonomous-benchmark-stability.md` | `f7c92a0545ca7e4e4684b804ea8211a9fc72d9a2da8aedfe472bb235cba7eb62` |
| `docs/development/tk14-r19-request-abort-forensics.md` | `c0ab21e590649658a6f71971fa84b12c35676e54d022786e3bc0bf1f7ede2746` |
| `docs/development/tk14-r20-autonomous-evaluation-protocol.md` | `0c69cc6f22df56995b0a99b942b3d355f3bf4436cbcb683bc5b8627d0c91e978` |
| `docs/development/tk14-r22-acceptance-matrix.md` | `2bb3dc5ad19b55766cf0a14665da5ab9860e046b602c88f141409b533b382281` |
| `docs/development/tk14-r22-cross-platform-readiness.md` | `b0f2d9bd0abd41f61b08816b128a31912465bde588de9fc897b5076e1ba21817` |
| `docs/development/tk14-r22-installation-rollback.md` | `18ff9552c538cc6da7817d658be12b34d69ba06d542b47620bd161e107a011fd` |
| `docs/development/tk14-r22-native-runbook.md` | `c6e36765d2bd75850553eaa6f484a611fbcd7945aab05b7627ddcbfd0ea96971` |
| `docs/development/tk14-r22-release-blockers.md` | `d011bb2f7433419361adc457a4434eae6be406e7cecb33399f897f738fb851e2` |
| `docs/development/tk14-r23-native-qualification-report.md` | `584ebb64dd1be3b4403da5c70948f19004d945c517ca7bf7108e113ece07889d` |
| `docs/development/tk14-r23-native-runbook.md` | `e7ee03df13d01ab6e0ba45640a267968ff134a4966b5ef5bb30ceafaf692b483` |
| `docs/development/tk14-r3-compression-activation.md` | `cd2f5b5362d078d325b6b9f5f0a8621bef8695148b9363a36a8f07721146150e` |
| `docs/development/tk14-r37-live-readiness.md` | `64821da30ae42b558514d099732c6103dea53fbd33fcfda5ebf44763abc75700` |
| `docs/development/tk14-r38-exitcode13-forensics.md` | `b3469fdc034b1d48f3c766ecbd1a4ed9035972097c1eaec289ae8b0207180bb7` |
| `docs/development/tk14-r39-minimax-native-provider.md` | `876fa4f93fcacf277f352e92850a948a332fd61d6a1d724bdb850180fba3f6c7` |
| `docs/development/tk14-r42-v1-abgrenzungsbericht.md` | `665d767c9cddcde54fa8bf9273d3ed66c284b6ca3db352956886af9dbfa2f49a` |
| `docs/development/tk14-r43-selective-compression-report.md` | `8f8f0045f60e05f3393a0de101bee350e0d89afa24b699a01eac8ab1d8490b5c` |
| `docs/development/tk14-r45-task-aware-compression.md` | `857725432efbc5c4e150ec41abcbcf97d54d6b8fa282291e17086ba6625f9767` |
| `docs/development/tk14-r6-stability-report.md` | `00d414968e270c858cbc00666709bdafe95b70ba388005866e80f8cde2d3359a` |
| `docs/development/tk14-r7-evidence-lifecycle.md` | `2fa63e3eef5d2cc5642e0905db60d4828fd41e44364058c810de30879f981cb5` |
| `docs/development/tk14-r8-multi-original-restore.md` | `8ca0f70ea8185889b4cd0c6a73e467beddc99ee26a82b36e9e0469f473af8ccd` |
| `docs/development/tk16-tool-call-optimizer-phase1.md` | `0304a718e17783d8e956d6f6721206d810d26fe68c4f87ba17a99759207cb08e` |
| `docs/development/toolchain-guard.md` | `e6b5f3c6defb109a2d456abc3dacf5a161c56f1ced5797375c06e9d67b4856b6` |
| `docs/planning/implementation-plan.md` | `55055e37eba14554274e26e3445266cbb8d69f1b321c4483df7dca1fa927c6f3` |
| `docs/planning/live-test-checklist.md` | `a3d0e423b676a2c3519c2f9dd733c52519b471cfe96583dbdb1de17fd467931f` |
| `docs/research/02-headroom-fermat.md` | `17bab69eea93542690fcb82a4e32333949009fb18379cbff2a46d22f54a9a69b` |
| `docs/research/04-cross-platform.md` | `d8c13cc9961c2d6fe8402558bc76805b27be4fd4a93fe134c2cb038f57d1727d` |
| `docs/research/context-mode-omp-evaluation-2026-11-24.md` | `ac13d6d061db3c1b29b2920d417a7bc28b8fc8b326f00c4a4ae18f4daa680fbf` |
| `docs/research/mco-closure/tk21/analyze.mjs` | `e317afbaaa5b73c0e3c63f38f5c8b6c7472d909dcc6253bda9c0a6c06d11d40f` |
| `docs/research/mco-closure/tk21/catalog/dump-ext.ts` | `6c1d0b1a82cc093f308533687137f171e7fe68f5e47b4a4f0dbc3cc6c89930f0` |
| `docs/research/mco-closure/tk21/catalog/dump.json` | `2b008c676a3230135ecfb2317f4529afcf34ecc9ecdbebf9e7428e92ba9953ff` |
| `docs/research/mco-closure/tk21/catalog/measure-cfg.mjs` | `61b75be6504cc1433b9f0ad7b41db2e32573d58ba5e14a38bb52c9ffee93618b` |
| `docs/research/mco-closure/tk21/catalog/measure-solo.mjs` | `13337a8f441fb7343ee312a983cb220709c49067f34f1f5386d1e31b388d969c` |
| `docs/research/mco-closure/tk21/catalog/mount.mjs` | `202205e7b37a53747009568ad0558b4f642be9ba1fa681779c0cc2f1291072f3` |
| `docs/research/mco-closure/tk21/catalog/projtest.mjs` | `9e8ac1b4443dc8fc51d8626ca8c62418c73ba428c7280556918a3cf00aad9284` |
| `docs/research/mco-closure/tk21/catalog/stability.mjs` | `6e20c8229761ffbde771b670278a3bb9f0de68f3c5ec5f0751bb9746c38c2a1b` |
| `docs/research/mco-closure/tk21/evidence.mjs` | `3ecc68e90d33baac3e83e69d0dfe8fc1c144a81492a7d444b9215815f27e32e1` |
| `docs/research/mco-closure/tk21/final.mjs` | `5cbd37b58f23dab8dfd9eb3d7c4d67c0a7f9abfa607bbe15cc9fb678e14cbcb4` |
| `docs/research/mco-closure/tk21/scan.mjs` | `dcf2ad7f00c47aea4a539cae02adf80f4e28895bbe3e7676f86e70c2de5391f4` |
| `docs/research/mco-closure/tk22/candtable.mjs` | `d81ef2d2f64ad4a40a78008620a69e91e35c19b667a507fda7607b1b0e7e3d2a` |
| `docs/research/mco-closure/tk22/canonical.mjs` | `159fd2472bcf4fa5337fdf49d9d3942bed195eab6b1400666383bcc9df877fde` |
| `docs/research/mco-closure/tk22/carry.mjs` | `e0bc5c8073064f4a6fb9378fc6d7c91ce99599c2286aa4693413a0ae1246cd58` |
| `docs/research/mco-closure/tk22/classify.mjs` | `9227738d4304fb97d9b394b5a655bf1c41930dfadb1ec85e9b1ed8bf2a1c02b3` |
| `docs/research/mco-closure/tk22/extract2.mjs` | `a8f2ca34899960c476bf651d97cc238d9b16d0ca2fd6f74cecc38ae6a856516b` |
| `docs/research/mco-closure/tk22/perrepo.mjs` | `c2464d4741d9069a0487a976983bfc7e707289c34eef6c734eb1e2b92fc40be9` |
| `docs/research/mco-closure/tk23/abortcheck.mjs` | `f8b2b57c2631abbe2c662368394cd4247c09ef0ae252973bbc70ee2f1cea656b` |
| `docs/research/mco-closure/tk23/classify.mjs` | `9227738d4304fb97d9b394b5a655bf1c41930dfadb1ec85e9b1ed8bf2a1c02b3` |
| `docs/research/mco-closure/tk23/dist.mjs` | `87df036d51351d8cb2bfc8d523eabc27a2a9595bc91a9c9405576749f218eae1` |
| `docs/research/mco-closure/tk23/durations.mjs` | `6c4e09cb19bc67c7de8c9bb07f14eb6b18457f7f36b693c4c3583169aa96c8b7` |
| `docs/research/mco-closure/tk23/episodes.json` | `93daf49fe105773d06514533bfcf92bfcad7866f06d4ddb2852f30879a80802f` |
| `docs/research/mco-closure/tk23/episodes_final.mjs` | `c7ab80f0eb1c67a1906052bb10eb97c282a0bb731954f5b1a9122a663ac5601d` |
| `docs/research/mco-closure/tk23/extract3.mjs` | `04461ac6c21dae80a12bafc8c8db270597adfc0e68aad0792c968048c08d4a31` |
| `docs/research/mco-closure/tk23/extract4.mjs` | `02f672bbef5f2c4365a3cd7faa0b4a439e03e52abd739f0fc554c572fd872a5e` |
| `docs/research/mco-closure/tk23/final.json` | `3c1026ee69c436cc5bf45702c37fd11bc95e2d93c6c08d9f652f3338c2adb435` |
| `docs/research/mco-closure/tk23/final.mjs` | `24a153f0cf2e759a728984514010064be614be642cd74fb5632c22f897350943` |
| `docs/research/mco-closure/tk23/final_table.mjs` | `5e460913d70bd66ba7aa659c3f08e26f8c17d8520a1f535e778a74f320f6956d` |
| `docs/research/mco-closure/tk23/gate.mjs` | `d2568a916babc64d64d70cd7afb96e85f0a891539b7ec740c5652124113d7234` |
| `docs/research/mco-closure/tk23/holdout.mjs` | `af469f06a2403fb8ac11f81e2361f65b4fa0c600adbf9ce07a9609b9a4cda4a5` |
| `docs/research/mco-closure/tk23/holdout_final.mjs` | `684531277725d2b912983e8fad867c9ccc28b87a39b99702374be50ff54b94b9` |
| `docs/research/mco-closure/tk23/loops.mjs` | `1028a6962242f66cee03bc21076fff322a9d5e16834dc3ea74fa83e0b4819df0` |
| `docs/research/mco-closure/tk23/models.mjs` | `9b075a04649200bdf70a1fdac084a8d4d47ccb2aee5fce1889703790b9b402c2` |
| `docs/research/mco-closure/tk23/money.mjs` | `2bf3ee3e4d224e29964839ef82b3804441f6bfe26fc71d10d02143ee5fd4aaef` |
| `docs/research/mco-closure/tk23/net.mjs` | `ae66bd5035d6d153ddfa12a931a510352d07ed1083336797eecd4280555bbb59` |
| `docs/research/mco-closure/tk23/precision.mjs` | `cc6dc1c4efe8f5301e7122a55c5c2f7040d41e5d8181657f41cc020aeb31b0a2` |
| `docs/research/mco-closure/tk23/priced.mjs` | `2c5a981debf9a45e72d1f79359a2ef9072f6de4ce6641e0537397d261b484240` |
| `docs/research/mco-closure/tk23/resolve.mjs` | `6dfe39d23085640aa8e3b3385738001cb3b68874c4d5571fddf38338e99887f6` |
| `docs/research/mco-closure/tk23/sig2.mjs` | `ef95919bf0fb465af7c6c2422a2f66e24a9557e7b09a1ce2b3d76ebd2e47a916` |
| `docs/research/mco-closure/tk23/spans.mjs` | `91d3d0097d0a9e235aefca6c39402c4cb94fc22624991d8638d8f1a6ac4ed1ee` |
| `docs/research/mco-closure/tk23/spiral.mjs` | `377a9d8562d9699007e98b6fbc348124820674969fc19698593c06ff36eebec8` |
| `docs/research/mco-closure/tk23/spiral2.mjs` | `7bfc42907063e483bcfe5691c98551d53abfba4e93303831b32bfee105708ab9` |
| `docs/research/mco-closure/tk23/summary.mjs` | `2dbdb9e308349422032e5c95d763c4340986af54e9b8c00abf0223331128e47c` |
| `docs/research/mco-closure/tk23/table.mjs` | `5cf3c35611ce085067e8271518a505725afb3af14bf12c3983fb2f868bead9f5` |
| `docs/research/mco-closure/tk23/te_guard.mjs` | `7cb017957eed2959737b953d44aa25b489b8447cd058ec4cf2b739b5131810e5` |
| `docs/research/mco-closure/tk23/te_real.mjs` | `dce3e3692a460ad79e79e3c93cfd3003d91e0b007cad103a8835b5f6c70f4114` |
| `docs/research/mco-closure/tk23/te_real2.mjs` | `37a33bda3bced59563ac4fac18577e2601a6af572387fbfdb8247d2f9d22a921` |
| `docs/research/mco-closure/tk23/union.mjs` | `d8d780f3e0d3efb1b1948db43c14d6fbc33ab9dc48975135956ffa0d50be845b` |
| `docs/research/mco-closure/tk24/TK24-REPORT.md` | `259b6b1c661a93d55aae52236f53ccaccf3cd3371634f37634f6669e4cba1de7` |
| `docs/research/mco-closure/tk24/allroutes.mjs` | `262917721636d2295db7ec49af5ebae241cbd346a3cb0a562c3323adb91e3d5b` |
| `docs/research/mco-closure/tk24/analyze.mjs` | `2f7a45e985609d21f8c0548e8b8f10965f5bbdadfd94f29053ba38cd4067a7a8` |
| `docs/research/mco-closure/tk24/batch.mjs` | `73105efd4e699b1bc562ed8bd70c00522554a47b4320943cb67a4a00ea55a161` |
| `docs/research/mco-closure/tk24/cache.mjs` | `03a467f76f9f93641dce649903136a1322e06ad3a5f84cd4b5809f4556fec2d7` |
| `docs/research/mco-closure/tk24/calib.mjs` | `33d8bd9c4ff4e36f11bf398bbc2ba714c3914459676707b053b2fb3969ee9177` |
| `docs/research/mco-closure/tk24/calib2.mjs` | `9d4c9341d0660ebebcb4da150ddd56c197b82581a3c050513ecd8ef4b269b6bb` |
| `docs/research/mco-closure/tk24/cold.mjs` | `223e0e0d627c73ebf0c5fa3282ce08e03ccf64820edbfe7b83c7e43ffa26595a` |
| `docs/research/mco-closure/tk24/comp2.mjs` | `32d7bd4dec287ff840aa3325917e9e073abdd46f85e722f338bd80d974fe9475` |
| `docs/research/mco-closure/tk24/comp3.mjs` | `2191eca679d7e2de8baa5c3590950320bde3100cc628a6bd5e2004e253083bfc` |
| `docs/research/mco-closure/tk24/comp4.mjs` | `c95728b60358760a787668b8b2492acbe0a9c40065d53c228097e875876c4151` |
| `docs/research/mco-closure/tk24/comp_boundary.mjs` | `22e970cf2325819f5d8899d4825f4845205edfcc9b9d82f2b11a81ec3f6af0e0` |
| `docs/research/mco-closure/tk24/comp_boundary2.mjs` | `190d908397c04a1ab1595a01cb934303a0443516019bf92c7eef12fff2277ceb` |
| `docs/research/mco-closure/tk24/compctx.mjs` | `efbc0894b4a925240173aa030131e55922dc68a44fbe5563b17ef898c06a6de6` |
| `docs/research/mco-closure/tk24/compose.mjs` | `22daf4ea490e1afbdbcc64fd1a95a43ac0f677181b3d588028d91aefb3a6d187` |
| `docs/research/mco-closure/tk24/conc.mjs` | `cdc62675a471e55064605c0d4c1723e668174e2ff85f110da7acc2600647eadd` |
| `docs/research/mco-closure/tk24/core.mjs` | `a3f7daf0a2b2fd54990f4ebb2eb739f9f10b441ab60d47bcd10566d7e7c7a1c2` |
| `docs/research/mco-closure/tk24/dup.mjs` | `ba1939a482501af595432aba6a83ee6af7edcf245a9bf3bd7cd4adc6adcdcdb2` |
| `docs/research/mco-closure/tk24/econ.mjs` | `e0dc9f4dd28c8b08cdcc0085626512bfe998b946df6c40ad5b3600634c0d09a5` |
| `docs/research/mco-closure/tk24/exposure.mjs` | `d3ce0cdd6ade44806adfd338f5e82d33e7bdec490eb08dae1c3b6e0f62a0c13e` |
| `docs/research/mco-closure/tk24/extract.mjs` | `f21f9376010fed8eec19f5487c22de96a1b2d568b6d0e2140cbf339be7fc6ab6` |
| `docs/research/mco-closure/tk24/extract2.mjs` | `f70d4fe4a26f5eea3bc32cf6ce456c8937fd99ee4e24a6704adba33018b4d950` |
| `docs/research/mco-closure/tk24/extract3.mjs` | `3005c3f437e5c66bc415cac266617412ff752512e3f59e728db228f96b49f2d0` |
| `docs/research/mco-closure/tk24/final.json` | `0dbe8f7a6906d4b4fe30106b38a816c57ab3f0e1bdb3e5f12e008b02248d2238` |
| `docs/research/mco-closure/tk24/final.mjs` | `9ec67d61bef6c0acfd3b195e94419828a5f3f8f9ed0c2cffeccc07938ac566ae` |
| `docs/research/mco-closure/tk24/final3.mjs` | `c3bc6e1a3b017044bb182e09805d3b3f9454fe2ab0cd6fbfc9ce7f0a287ef5b6` |
| `docs/research/mco-closure/tk24/final_numbers.mjs` | `89ce9e96a2597ed61eb0ff11dac3bc47a9c3f9956b2b8f905f630344a63de431` |
| `docs/research/mco-closure/tk24/gate.mjs` | `4dfed7744e6f7841c5f41b065bfb5ae94f3ed01826cf224ae18bb4b7e4c8daff` |
| `docs/research/mco-closure/tk24/gate2.mjs` | `a0f4d76e3ad1dc5314a49818782eca5313ffa676af7781fbfe64b3d103b83553` |
| `docs/research/mco-closure/tk24/idle.mjs` | `ad2cb49b0193a2362fff9f9217fef90308af678f59678297cdbca01c06cddda5` |
| `docs/research/mco-closure/tk24/kscan.mjs` | `adbf8570cf11556c071df06407fc928bbc8c325a9b64cf67af3778202f3814c7` |
| `docs/research/mco-closure/tk24/last.mjs` | `ef2f40e1f62f834545de5822a9a086897cf06c9fadb718c2ba4ae30f0df0ad67` |
| `docs/research/mco-closure/tk24/ledger.mjs` | `9abb880b135150adabff468bf8c0fb944fee7751ad5b8ed14ffc231bd9b13fa8` |
| `docs/research/mco-closure/tk24/money.mjs` | `6042483952463387436be4322b10ebf47243af8bf58b9e7798f358a9fadc17f9` |
| `docs/research/mco-closure/tk24/p3.mjs` | `d2547921f77286718d2d9fb9628a74d6175599e89e6bbed7a0e5661909186b71` |
| `docs/research/mco-closure/tk24/paid.mjs` | `123d8a4b712517ac7ac79f3ad3005c68dcc110598bd7eef5e816eaebf3fb53fe` |
| `docs/research/mco-closure/tk24/paidctx.mjs` | `d605bcca259ae098c25202d8f31003c42082c754a40c38a62b0417d18c6a1525` |
| `docs/research/mco-closure/tk24/paycomp.mjs` | `f3a6b3af3cbbebfeb6352f04017755a492f7b55f52cc2a3902415ceee36efe14` |
| `docs/research/mco-closure/tk24/policy.mjs` | `61ce8a525c961f452d16d115793902ac1db3e7528471adc2876fab1317ad9c2f` |
| `docs/research/mco-closure/tk24/policy2.mjs` | `72e5846ccd9848e67210e7d054e43dc9216bfe7667646341873dff011d9b89d1` |
| `docs/research/mco-closure/tk24/policy3.mjs` | `ae01ed1efe2b861d7b89a904d91bef37d7d2d3c652d3d525831f5433e9fe77f2` |
| `docs/research/mco-closure/tk24/postcomp.mjs` | `2ff94de3154a1e21b8358a9d7ba3bc95e679019352019bb73c1b234da66f3e40` |
| `docs/research/mco-closure/tk24/rates.mjs` | `9ae7339a18a41dcb02d23ab91709ff96c2f37eb5fb7316627ef69a6a3f34f2db` |
| `docs/research/mco-closure/tk24/rates2.mjs` | `0a5d2f2fa42bae29b3768226f6fdd52e2fc1f73c96bab7d06bd25d5949a3124f` |
| `docs/research/mco-closure/tk24/reconcile.mjs` | `ece650fe3e3e59e7950e3bf12ac48dec9e091f465caeb81901a897770a2f780e` |
| `docs/research/mco-closure/tk24/refetch.mjs` | `356694aebff672d8dfb0d466cfba18915b77350448124764fca580f6ada86fd4` |
| `docs/research/mco-closure/tk24/report.mjs` | `163e3824a3262405fb2b42d5d27896ea1db3777e61e2826e0cdf04f14a3fe5f7` |
| `docs/research/mco-closure/tk24/risk.mjs` | `97bb054067e74a50b2d0145081b263df33f46ab140f47f84b17f9151b6ddc23e` |
| `docs/research/mco-closure/tk24/robust.mjs` | `52cac4990a8de6b3805c03e953addb6cc3785330364ba57c73dfdb9df9110e29` |
| `docs/research/mco-closure/tk24/rows.json` | `ebbca3ce4824cb784aa9db67d6aaad79b3cd1aa538d689b3cdd06d745f9ca33c` |
| `docs/research/mco-closure/tk24/sanity.mjs` | `f6a8be18d251b43772b06f3067cbe4ec709672392d518e2a528d18a2c84bb02f` |
| `docs/research/mco-closure/tk24/sens.mjs` | `3534ec66fc192a4632c84da38ac989fcc47b4598a5744efd212a7c081af080ef` |
| `docs/research/mco-closure/tk24/sens2.mjs` | `951a9d0663ee186e4f7a7a8e53b8bebb410a583061013d9f3b712c54cb92be59` |
| `docs/research/mco-closure/tk24/table.mjs` | `eb0ae6d56649ddad4423e46db3cfcfa0fb1b5b486dcf73a3d7372d93197e6456` |
| `docs/research/mco-closure/tk24/three.mjs` | `96eddc33e9b2ca87b836b97ef79d76a2e876000c1652033051d84bf99eac9e7c` |
| `docs/research/mco-closure/tk24/v2.mjs` | `746269b1ebcfc2063b9feb450ace0b52ea020bf1c0420e35ae0d5a3be930d21f` |
| `docs/research/mco-closure/tk24/v3.mjs` | `6a087117c4a10c0b755b246206570b5e7068b607d1af3a134cc44dccdac985b6` |
| `docs/research/mco-closure/tk24/whole.mjs` | `86b1fbff3e2b1f5efdd530ecf4b9397ee517a2ca2bdf2ab9fb98fcd22591e44c` |
| `fixtures/tk07/diff/01-multi-file.diff` | `3cc66e041ca7028cf40199c14026856fc9ecb02dbbaca152a4e2f860028864db` |
| `fixtures/tk07/diff/02-single-hunk.diff` | `88eefb2d9f9eaa35418bf1d34a62c9cf91d95dd7e21e5854b2a5bf1c48c71a74` |
| `fixtures/tk07/diff/03-crlf.diff` | `1bdc6db991359fa9ba54ecfae8fcacd4827fac237d3226cacb4e6d6f41cee54c` |
| `fixtures/tk07/diff/04-rename.diff` | `dacbeb1b45c91ccf0181bc6837d91d4a436ad9ce91dac184350b67f2fdefb54c` |
| `fixtures/tk07/diff/05-binary.diff` | `d87fafba38fa69a28b1b935b6d945dba55852a4b3957ba6755e1415e40fe155a` |
| `fixtures/tk07/diff/06-new-file.diff` | `b7613b799ca4e6148d675f22499d067c201e5fd672ba3aa5ae7c3713a6e71418` |
| `fixtures/tk07/diff/07-no-context.diff` | `eab8cfa227aaf5e58cba5191401be6309f7e41e211544e8ff098e8c0b50d5e53` |
| `fixtures/tk07/diff/08-large.diff` | `89e8ef4adde86758a58999011b7374b4a133fde7eb3001d11a5ea6d30a6d6300` |
| `fixtures/tk07/expected/diff/01-multi-file.diff` | `63031d2ae0361a8ddfc07b9e7a71a26db3ead2951fcfec8d33ebb5521c5ca399` |
| `fixtures/tk07/expected/diff/08-large.diff` | `7e0c83d57eb73fe9e3d7d16fe3b7e3075cba0f176c997284a183ee6117e72ca7` |
| `fixtures/tk07/expected/json-array/01-api-list.json` | `3b84718d1bcf0ba046d7862cdd25610ff4cea9bf9068761bf16461c3ca979c04` |
| `fixtures/tk07/expected/json-array/04-unicode.json` | `f68f9fdf821bf1455c297b7e0e7fa94e0413a65082253a42712e23bda57edac7` |
| `fixtures/tk07/expected/json-array/05-escapes.json` | `85eccbb15b17ca05d63144279fb67bae871b8a4d2e2effe630d5d3bb26c1fa54` |
| `fixtures/tk07/expected/json-array/06-duplicate-keys.json` | `034850cf7b46cb4323f372e92fa2002e495bdc9c40253bd628bff4203bd2b191` |
| `fixtures/tk07/expected/json-array/09-single-element.json` | `142b0266782f019d260ea65ad122319ae20498810d221f959ca23d8f9754607d` |
| `fixtures/tk07/expected/json-array/10-log-records.json` | `bb18204a0bc1bc11a9dab726f5aa5f0668c1f664e1b75bbaa0d3b1ad766946bc` |
| `fixtures/tk07/expected/log-build/01-jest-failures.txt` | `b856698e4bbc522d53912e3418e4b6957b63568701081bdcae84dc74a7cb3541` |
| `fixtures/tk07/expected/log-build/08-npm-install.txt` | `78e92563d3af5b63b069da701a3b68fed3c3d3720af743f382c3f9650982ccbe` |
| `fixtures/tk07/expected/log-build/09-webpack-build.txt` | `7c82420395fb7b512086f4da79e8f88c09d6fd6dc7b74406f0e097e344704270` |
| `fixtures/tk07/expected/log-build/10-dotnet-build.txt` | `01db7364196e8fb6951fbe3f4cd65bf3994983782f9a373446956e83f3c9180c` |
| `fixtures/tk07/expected/log-build/12-gradle-build.txt` | `ba210c4abf4ad3efa292e5bf4fe76d2c245979b6031d473030b4f7b5c560bf0e` |
| `fixtures/tk07/expected/log-build/14-jest-long-run.txt` | `b9be73d823f3cdaa0e3839073cefec8d9c45eefd76b28ecf9eb029e0eab083b1` |
| `fixtures/tk07/expected/log-build/15-webpack-devserver.txt` | `18ca3adb4162be1de1a9a5394e18b6c502eb1e99dff172fc841896a76dece5ae` |
| `fixtures/tk07/expected/log-build/16-gradle-long.txt` | `9c416aaf90e23b0ef7a4963feeb9977f7178c0b043fba4238bf007b840ddc9eb` |
| `fixtures/tk07/expected/log-build/18-ci-pipeline.txt` | `2655b36f10b0390fc820ff1f408b35f2c3f09dfaafdfc2b53c3cbed280a7fd1e` |
| `fixtures/tk07/json-array/01-api-list.json` | `003ddda086b6691d75d6a5273ddee47fcd86508cf6b18a9a5b99e8f19e32407b` |
| `fixtures/tk07/json-array/02-compact.json` | `fd9f773f03b606ee2156427e8f84d9a6b4711590ebc5be92477d9fa503d33edb` |
| `fixtures/tk07/json-array/03-mixed-layout.json` | `cb7d0ed24ba594e9ae9999c2163f3d26f07d1ef5cc844aa4855c5f9d23c7d172` |
| `fixtures/tk07/json-array/04-unicode.json` | `e161e53b3d76b070e8a213e33e07cad44c76bbca11bbb9013e6e7dfab013fc85` |
| `fixtures/tk07/json-array/05-escapes.json` | `8d72ab22819fd1f0263b725cceed491d15b371ecb6f36ee38d9e1a3f7dec74b5` |
| `fixtures/tk07/json-array/06-duplicate-keys.json` | `2076f11c8906642a7e4c756304515d2172481d8ce9cfebf6ba5e8e207dadc162` |
| `fixtures/tk07/json-array/07-empty-array.json` | `37517e5f3dc66819f61f5a7bb8ace1921282415f10551d2defa5c3eb0985b570` |
| `fixtures/tk07/json-array/08-nested.json` | `6b3074e53b5ef90f653acf41afc1e265992e4909315a0dd4a0c89cbe4693210e` |
| `fixtures/tk07/json-array/09-single-element.json` | `a101d0296ba41e609214092acca4b62e09a14e051730be0fc87bafeecdb2763e` |
| `fixtures/tk07/json-array/10-log-records.json` | `e193d13dde44180eca8482b0575c6ca7b030fcc8fd09501d3bf5c0b17539e163` |
| `fixtures/tk07/log-build/01-jest-failures.txt` | `d89c9169872ef8f66114459ece19fdd20457a7458e178ebaf2e6bfa96f48db80` |
| `fixtures/tk07/log-build/02-vitest-stacktrace.txt` | `41ef8dc0948b3bb7a8e82d5fcf09202d509b161156757b639903a09718a77b74` |
| `fixtures/tk07/log-build/03-tsc-progress.txt` | `edfbf2c95865100dc001fc38b7e573c47896ee79112bdfbf759273967da05c32` |
| `fixtures/tk07/log-build/04-cargo-build.txt` | `da70443e2e21e00d5163995de3f2136defe0340fac8e0ec573a43586fd63b30e` |
| `fixtures/tk07/log-build/05-go-test.txt` | `bad2010c940979932d10d813ea4d3f2ea7965fe82b0afb71b15a03d1419df1f3` |
| `fixtures/tk07/log-build/06-pytest.txt` | `e5af9d915cd914b189beb028d1fc1afb25ea3bac2d0f90475b6c65fd3cffb1ff` |
| `fixtures/tk07/log-build/07-python-traceback.txt` | `ee77b032e80c313af433d167676f4c74fbf8951e6ecfe21e2eb77ebb2dfcee58` |
| `fixtures/tk07/log-build/08-npm-install.txt` | `05e5d6681229aa8ba365cd5a58e5c9c557a2ddd60ef4a1d90a9b010980ff2636` |
| `fixtures/tk07/log-build/09-webpack-build.txt` | `219c8d0a5e372a5c7bedf62e2cce52a9d0617ada30706bb1745cae63d14bf339` |
| `fixtures/tk07/log-build/10-dotnet-build.txt` | `bcd9009512ff16eeddd8729b9f26bd9bfd6275eb7c56c385a83aba043ae600df` |
| `fixtures/tk07/log-build/12-gradle-build.txt` | `0c3e2fefb8b145435ed19684342bb25825a140f571c7623bcc0641ce958ee743` |
| `fixtures/tk07/log-build/13-crlf-mixed.txt` | `705e40947a3944d092929baf3595a14d5bcd6382c2b1c4552c32b40a495a737e` |
| `fixtures/tk07/log-build/14-jest-long-run.txt` | `6a57a6a0d97ba67c24398edea31b939329221c33ac7e359f242709a8c3e6d885` |
| `fixtures/tk07/log-build/15-webpack-devserver.txt` | `19143d7eddabf1d8ff6977e73893708622768ce06e301a8430614ad902593030` |
| `fixtures/tk07/log-build/16-gradle-long.txt` | `650e2765bc976ca87e22389e5f9ee99e162ddc54e757d3c9d6b8b536e77de6ed` |
| `fixtures/tk07/log-build/17-docker-build.txt` | `b641715be56268e93b5204cf5846327b72c8ed7d6a97df41aaf4a0b84aab8b08` |
| `fixtures/tk07/log-build/18-ci-pipeline.txt` | `2495f985ec43da080bf2739237538ccfcb2ce332d9e62b0cf8bb42d1446220ce` |
| `fixtures/tk07/protected/01-prose.txt` | `3884ceba4eacc18d5654f47025254bad6889072702397ebf923e6554205b66b5` |
| `fixtures/tk07/protected/02-too-small.txt` | `dc51b8c96c2d745df3bd5590d990230a482fd247123599548e0632fdbf97fc22` |
| `fixtures/tk07/protected/03-secret-in-log.txt` | `d89c2ab2547a1b9a31c6b6e4a0d073953f3a00043ad50789cc9e56b1a803b978` |
| `fixtures/tk07/protected/04-stacktrace-only.txt` | `ee77b032e80c313af433d167676f4c74fbf8951e6ecfe21e2eb77ebb2dfcee58` |
| `fixtures/tk07/protected/06-instructions.txt` | `7a51d8580a3a8d42435d01c059d6954726d383ef7f5473aeb5f7d27c67de2967` |
| `fixtures/tk07/protected/07-repo-relative-paths.txt` | `be82ef4cce1dc5513b91280dcd9a1d851710c57f05cb748148faf915d1c21fbb` |
| `fixtures/tk07/protected/08-call-ids.txt` | `0245412e9f508407f0ab73d87037b4c418c84113aefbb7d1fc4780b23609da93` |
| `fixtures/tk11-omp-native-probe.ts` | `bcd03d66daebf8dc23d5f6375bcf7d86e45fc45b7d043d99b52c76ca0e098f63` |
| `fixtures/tk12-omp-host-integration-probe.ts` | `b88b8b0b9ab0d495e34f03277f8524585da109d4bd327cb04e8e04a7e6a4cfc2` |
| `fixtures/tk12-omp-native-contracts-probe.ts` | `4357b51fa054a532dd3677d72dead8415a1356682b42a9cbcd4ffb593776b51b` |
| `fixtures/tk12-omp-native-probe.ts` | `b6e62178a5f64858f473a0b3216989089f1994b238a16c45f0d08eeda227a899` |
| `fixtures/tk13-pi-extension-loader.ts` | `e228620eed620a7a939beca4446276fa8f98d86306450edf1806e36fd11d1a6d` |
| `fixtures/tk13-pi-native-fixture.ts` | `839ce3db40b52999d0d5485eb53532e79f1028fc06c6b6c6f69fc4ea10cca823` |
| `fixtures/tk13-pi-native-guards.ts` | `3cf27a73a069ef538e193c4e91f855c163d046d130acef0c286d3f7ffd88d596` |
| `fixtures/tk14-pilot-lab-extension.ts` | `577c81896b5c709ac5c2119990acd77bdcc8c7ba1e6a002617a01b6170c4c29d` |
| `fixtures/tk14-r13-ledger-child.mjs` | `f24c0c3444415aee234eba8ab20802606c381503ca5f286c97f570f56d33ed2b` |
| `fixtures/tk14-r15-auxiliary-probe.ts` | `d616c82ef4d7f63b1bc5a3b15470cd15a6c19ec6aa43686e6a0ca099fe86f2b7` |
| `fixtures/tk14-r15-benchmark-extension.ts` | `9dc6ba0e9448bb39ac931ada1cee8b238b7341d5c3ab04c95383b342646b850b` |
| `fixtures/tk14-r15-provider-probe.ts` | `7227ebd1e2d1319f605854891ddfcc6b471448862547601fced0be50d6c2ed5f` |
| `fixtures/tk14-r15-reserved-name-probe.ts` | `37ab9d837b6e619a7986da03de8668fa910e88c960f6be3350405ba3971bc338` |
| `fixtures/tk14-r17-update-suppression.yml` | `fddd1a73d4e342514f496be9e68594574a6b27c27e9a285de92734f3407c9e5b` |
| `fixtures/tk14-r24-symmetric-extension.ts` | `4a88bb9156136befa50f2a2709e87719cd58f74d908a6c9e2f7ba340a8b0f5d7` |
| `fixtures/tk14-r27-qf1-original-answer.txt` | `4620f4e0ee39cb4b66528671208cbd6badf26b095c9b45746b1d5337808c2e5b` |
| `fixtures/tk14-r29-intent-probe.ts` | `b763f14c4ab5d6a31af81d65e9c526ab91c46c90966a64a62bbd4423ea65482a` |
| `fixtures/tk14-r29-v1-native-acceptance.ts` | `6802ed9860ae2d83473d4d3ab07a44c8a8626e3d2d9f2aed8afcbde47a022e20` |
| `fixtures/tk14-r3-native-probe.ts` | `283f2b74a83258e34ef66b8c06d51ca943e5d4d6052bb40f9ac88c0e11da394b` |
| `fixtures/tk14-r3/manifest.json` | `f963cf66ed68206cfcafb4d64d6590fc7460ef5111444c5124f7b1f1551131c4` |
| `fixtures/tk14-r3/task1-test-log.txt` | `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3` |
| `fixtures/tk14-r3/task2-byte-manifest.txt` | `e0b2526e9f7c063f4a5b4a26b105726af5cfe6a6dab0d1e56fbbec2eef96afae` |
| `fixtures/tk14-r30-arm-extension.ts` | `08470cab478993355dd159f916a14a244e78edd09a0d0f55092a172ee2368c6a` |
| `fixtures/tk14-r31-measurement-extension.ts` | `f98cd814ad909c0ed1172bdc1985168aecde65bc1d40c393375f8132aec24f95` |
| `fixtures/tk14-r33-v1-beta-native.ts` | `a47797a634a077cfeb126cd46f025253f88fd102b498a97881b84e8e5b006a79` |
| `fixtures/tk14-r35-local-beta-native.ts` | `c0f6b2098584fad3fbe187f3ed6ce3a89c6698be1379c6e38331d35ccdaf7810` |
| `fixtures/tk14-r36-live-extension.ts` | `92b9171ff0186953988dc6675873e32d1e789d6e198034998c4b7cac0d0be7e8` |
| `fixtures/tk14-r37-live-extension.ts` | `84162734090ac9269f3ea282f162eea409d7ec811055916d092951b7ba57cfdb` |
| `fixtures/tk14-r39-live-extension.ts` | `6c9ead6e925b3f6de5e63ccf47cacbc521be03991b307f12dee97f8ed3ca489e` |
| `fixtures/tk14-r40-live-extension.ts` | `59f83a4e9e2eca7b24c5bf06f731cf6ca243b282d94f2f893ff770aa1395d7ea` |
| `fixtures/tk14-r44-live-extension.ts` | `4926280ba4b76a1bb893c4e84cb2eef79e1373f910566f43989c37c2ba629ef6` |
| `fixtures/tk14-r45-live-extension.ts` | `4b230ba19a417dc8ffb66da84fbc8ac0ce0667f38ec559e173fc9bc2d2484467` |
| `fixtures/tk14/dense/01-repeated-prose.txt` | `3457021ad2999d8fbc5542ef4f2aa74543e24ffaebc809c6b423c20e27a402e5` |
| `fixtures/tk14/e3-add100-listing.txt` | `4a0d494728571a48b81fda433d2fbef182ff022cd238dbc17fd7076016f89871` |
| `fixtures/tk14/manifest.json` | `f491b8cb0336b2ce67220c3b852f4ca9d0b6aaf0453b53aaf0f0e4f8a18c96f0` |
| `fixtures/tk14/protected/00-secret.txt` | `06acfb2f92b105abef36ad4f972217b7450351dae87802c19d759376573369a0` |
| `fixtures/tk14/protected/diff-hunks.txt` | `5a2ab0af08c822a00aea419e5bc77079ff2d35b0cf97d995ae1951ebf8bf809d` |
| `fixtures/tk14/protected/paths-file-line.txt` | `73d47550d86b37c42aa87a70c89a882b1bd6391cd461a8f514c7eb14610e8f34` |
| `fixtures/tk14/protected/stacktrace.txt` | `6dfffb3d5eb96c3cfdbb5f101423e77907627e5953bb57310b6b309ea2bb5868` |
| `fixtures/tk14/protected/system-developer.txt` | `b58a75d35f64920b5764323e28bb06013010e688237afd299282ae36e40bc0ab` |
| `fixtures/tk14/protected/test-failure.txt` | `ad8ff04b34655bcc4e0a6b2f349bb103396d490201b5c7fc0781f83b2d3a81da` |
| `fixtures/tk14/protected/tool-call-ids.txt` | `de6615de116aa5c27f27f71179540666231866f21fe2c4960a97730e391c2767` |
| `fixtures/tk14/search/01-repeated-payload.txt` | `4fe931f56098ce8807df4797ffbb1506db1d8014bfd12842eb3c0a1bf0a20fe6` |
| `fixtures/tk14/search/02-distinct-payload.txt` | `d9289861ff0ed8031cf1a0f5fc418111976fa2d22484572807f93731557533aa` |
| `fixtures/tk14/tabular/01-padded-csv.txt` | `1d2a97841af90b61e8bdbe73fc4d2e399b243945b54db2651d83371fd4d86da0` |
| `fixtures/tk14/tabular/02-plain-csv.txt` | `fb76026f0070b3882a19d7006f842e4b755191045dd86488137dffaca8c39b5a` |
| `fixtures/tk14/tabular/03-padded-ini.txt` | `54e6afb332ef734cc29d6436ac68f8ef4f9781b22c224a09e5f96d4ab66ee32d` |
| `fixtures/tk14/tasks.json` | `24085cac15fdfc4ec08399a5be8f465465d95315175daf6a525adb19637b68a8` |
| `fixtures/tk16-optimizer-native.ts` | `d17c95f3086b1a37c888b25226d8172412f95ab3fbd49dd0aa099b665856ad49` |
| `fixtures/tk18-read-guard-native.ts` | `a6df20fd7e0ef863cc914aae63596ad42bd8ab131abb09b78b4fca3fc8dc1ff1` |
| `packages/mco-adapter-omp/src/index.cjs` | `a710855ff1a2291a0360ffdff8ae040da03573b91c1a91d75e17bbae9b11a631` |
| `packages/mco-adapter-omp/src/index.js` | `676f1070f2bfa8484ed1f790440b338dfd6045bd4d60413ef77d6a16f127a85d` |
| `packages/mco-adapter-omp/src/mco-extension.js` | `1cb90403e1348d1eb6ca01e913d4110730990cfbe7b63d11b6f5b090ac59f192` |
| `packages/mco-adapter-omp/src/phase8-output-compression.js` | `5d9ca0a9fce2ca5829ce8387f5a6fb1bfe2c22281ce129cdbb57d242653d2dd4` |
| `packages/mco-adapter-omp/src/test-log-compression.js` | `21c9bcbf0ae4a307c0cbf27ace9b8463fcc349348639d053c8bfb8d5a33db5d1` |
| `packages/mco-adapter-omp/src/tk11-safe-mode.js` | `cffa7450b237269cca32aefc8ac7746834693a754553896e15e130a12896ea58` |
| `packages/mco-adapter-omp/src/tk12-durable-store.js` | `02c289623b418e1f9dc239633b9c3306cbb3c06decf9fd741fa4003350cc0a21` |
| `packages/mco-adapter-omp/src/tk12-laboratory-authority.js` | `bf1a321c80ece8d160d61566e767683b654935b7c6fd2ef03b16881b24572c20` |
| `packages/mco-adapter-omp/src/tk12-local-beta-authority.js` | `9a746c35d05a765417e0edc45b4fb12dc3833f46fa8d4931ad6b154069766116` |
| `packages/mco-adapter-omp/src/tk12-omp-extension.js` | `e7a95f8700dd40e4af216ba793d1ef0cf5d562e6b93abc9a67ac637af1058ac4` |
| `packages/mco-adapter-omp/src/tk12-platform-report.js` | `735bfcda8914bfe50804c140a98cf78eda0a78df3c13c9216a67f690ae24fa3f` |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | `39aa4ff3ab5437285203d7a274f3d8efd90041fbbffeaa0d68173f9e271b7088` |
| `packages/mco-adapter-omp/src/tk12-release-gate.js` | `3cbc6dd8c255bc832b5fa26d2b950cb8a9f786e7b5e249e78297343fc5c04a7b` |
| `packages/mco-adapter-omp/src/tk12-restore-probe.js` | `c122c752663448a08514d5cb44ce19f33f28760b808ea41a8b992e5d61629a52` |
| `packages/mco-adapter-omp/src/tk14-aggregate-diagnostic.js` | `08e866b57f7bfbf9f73f7de574fb88bb97c162e213dae1a7360a09e4a95852b1` |
| `packages/mco-adapter-omp/src/tk14-compression-diagnosis.js` | `40e207085a5a5837b6f1f3b4e54a645cbb336fa4de6525d0d2367fdfd587e3bc` |
| `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` | `10d52fc68d141eb666c26f1eacada611d7eda49fce196e3608bfb2bba88365f4` |
| `packages/mco-adapter-omp/src/tk14-mco-v1.js` | `64899b1b53790f9aa6ea99a3ebe5c66d4248ce805b879453e97bb2bdd3255cab` |
| `packages/mco-adapter-omp/src/tk14-measurement-snapshot.js` | `838be95346530f18f96181ce0e354b5d5b55f13f6720527ae66306c6aeb62d21` |
| `packages/mco-adapter-omp/src/tk14-restore-binding.js` | `4a58731881c89268e82c75b0c81ebed857aed33d28716601981e0342f95c67ea` |
| `packages/mco-adapter-omp/src/tk14-runtime-pin.js` | `58120a78dc09b73d513e05b8493098cd239dea8c7c9e889d0e18cbb32020a7a0` |
| `packages/mco-adapter-omp/src/tk14-selective-compression.js` | `5adad657761456d97f7c1db8de2de60fcf5fca63982ca34fb5181e7349aa2ca0` |
| `packages/mco-adapter-omp/src/tk14-task-aggregate.js` | `4f60d480eb120203355c93d3c2d0803f1486642e4f2e08d5db70097f4b3fea93` |
| `packages/mco-adapter-omp/src/tk14-tool-result-bytes.js` | `b5f0ba5440dc5f9f168776aff7a2faf275ee03b01e0c84edbf79ee7107c9dea3` |
| `packages/mco-adapter-omp/src/tk14-v1-beta-entry.js` | `062355cf112d1b1fbd638a4fe9195378e1054c5d088d04f8a1b4090ef02f5af3` |
| `packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js` | `fb3aa8694b143a1c12d2ef4679c1df667398e4c12bc8dd98a6da9e4d30058424` |
| `packages/mco-adapter-omp/src/tk15-benchmark-transport.js` | `43471d475626a6dc0d4c870382230fffae65d26e92e4059defd73ea8cc8a271a` |
| `packages/mco-adapter-omp/src/tk16-tool-call-optimizer.js` | `9b1423d418d66ae00a22df6a01b47715868e57db12aef7a9d53108928da924b0` |
| `packages/mco-adapter-omp/src/tk17-tool-router.js` | `0944a580ad241aed90e406c587446838e16662438825f03f1642167a051198c0` |
| `packages/mco-adapter-omp/src/tk18-read-argument-guard.js` | `7db30eedf5ec187ed23b59f175334bf4fd645e56ca052b289a47a5d5146bc19a` |
| `packages/mco-adapter-omp/src/tk19-offload.js` | `c729957e2859f3b551dadb66c7189fa7404c6de9bd062e65b86cf2ec6e8ec5a9` |
| `packages/mco-adapter-omp/test/adapter-omp.test.mjs` | `261cf4142fb0a4694f433fa70ecf11a7cbec65355e1d30eec906d0b0d8bb513b` |
| `packages/mco-adapter-omp/test/fixtures/omp-19.4.1-events.mjs` | `d20dd564b1ea330ce7a6576de3afef2e26213bfa2870f8018f313acf1f90123f` |
| `packages/mco-adapter-omp/test/mco-extension.test.mjs` | `4ed637b53d1442fae3776610b40eb7fc91c2a43d9643a42270fb949d0277a3a6` |
| `packages/mco-adapter-omp/test/phase8-output-compression.test.mjs` | `c82ba0b730bf1ab09d309711bba259edadaa45fbe9b73d41a09c18b2a969d200` |
| `packages/mco-adapter-omp/test/session-metrics.test.mjs` | `ba402d0e08e0796bf36b2a5272f958123bb5d16f781e1e7368ada4379b7d7ea0` |
| `packages/mco-adapter-omp/test/tk11-evidence-cli.test.mjs` | `271d72df39941b008217bd6d02ced2669bab841da4d53fa35afe4f69c0300450` |
| `packages/mco-adapter-omp/test/tk11-native-pilot.test.mjs` | `4e968386b0dfa3c548fa7151065c40a73f1d429f80d8a7616b4a5cba2c77d288` |
| `packages/mco-adapter-omp/test/tk11-safe-mode.test.mjs` | `09389be4edd67280cca3ab7c2915a8b8da6b556493b6a290747b37ee812a6979` |
| `packages/mco-adapter-omp/test/tk12-durable-store.test.mjs` | `516eb4adbbb5f3be1e14add847f43f025d7d7b474eec3c8aea02b823054729ed` |
| `packages/mco-adapter-omp/test/tk12-final-gate-lifecycle.test.mjs` | `45a042f1471ffcde9b49dc1fefd52c72e46af57c83c07700065356d9549632c7` |
| `packages/mco-adapter-omp/test/tk12-laboratory-authority.test.mjs` | `cb41294ae38aeee59d37707fb7942a7d25fbbe53113c6440ed0c915aa4ed7abc` |
| `packages/mco-adapter-omp/test/tk12-native-contracts.test.mjs` | `c339ebd76ba7a53fb4782fb766152957466e56ceecc0c627f63d4a08e5ee3f53` |
| `packages/mco-adapter-omp/test/tk12-native-pilot.test.mjs` | `f120c54d89480cfc146dfa70d2bb410737e5068e0ee5f61076dd986ece6914d3` |
| `packages/mco-adapter-omp/test/tk12-native-platform-runbook.test.mjs` | `93d1d70649d579d5da130334aab73a3b4d6d040bb8d1d19c8ae41f0c0a18cbd3` |
| `packages/mco-adapter-omp/test/tk12-omp-extension.test.mjs` | `233ba385dcf69d9adf2a0e173404b8ba289eed925379ea1c84f8e0b67e042207` |
| `packages/mco-adapter-omp/test/tk12-omp-host-integration.test.mjs` | `62ab0168dcdd343e56b0c3f760b0847180e8f8876c3b5cc1bfa80aa6b8d96ecf` |
| `packages/mco-adapter-omp/test/tk12-path-trust.test.mjs` | `f5747701534fd470c95cf2c8956d6789c67b85d1644caf5d43cded268c6659de` |
| `packages/mco-adapter-omp/test/tk12-platform-report.test.mjs` | `63c337a4bdcd97c8e2167cb4635ee940ad0386236fa7e5e9403ccbd19dc43e74` |
| `packages/mco-adapter-omp/test/tk12-reference-adapter.test.mjs` | `ea31bdc3aa9ae186dd5499260f44d0b2bce75782b3125d1772108eaf71fb2c3d` |
| `packages/mco-adapter-omp/test/tk12-release-gate.test.mjs` | `4a9f2165ce3a932045b900cc935678487c72fea6950994f2f97d4d2e8a873e28` |
| `packages/mco-adapter-omp/test/tk12-restore-abort.test.mjs` | `67840cc21d5cc36f6afbb4b0210db4c99cf01f104c5307c68d3fa1ed8b4a4deb` |
| `packages/mco-adapter-omp/test/tk12-restore-probe.test.mjs` | `cd666331b2cba9985a19e3e61794bf1087c888d380604f44f8b6e2527cc5966e` |
| `packages/mco-adapter-omp/test/tk12-shutdown-completion.test.mjs` | `b0f666b40cad2e84c77807e81ad082ee66dacf271d14747ad30b603a363b2075` |
| `packages/mco-adapter-omp/test/tk12-store-isolation-binding.test.mjs` | `0c50a4fce3ef619eec2af16021fd71ceffd2c23d9f970af0575e9fece35f9850` |
| `packages/mco-adapter-omp/test/tk12-store-isolation.test.mjs` | `ad79e29c796bf38352a1b5181401d474928c1673708826e81767dd66b19d9a40` |
| `packages/mco-adapter-omp/test/tk14-abort-usage.test.mjs` | `5c756e69e500aad9464678c8f692e04beffb9bf0c700cf078e03f3478779bd62` |
| `packages/mco-adapter-omp/test/tk14-acceptance-wall-time.test.mjs` | `3aec63b0c4aac16503ebdee4e9abca56decb77e2e54756305599a8662fbbd573` |
| `packages/mco-adapter-omp/test/tk14-arm-budget.test.mjs` | `484eb63fe55638a26dce5bf3cde8918af0b1e7e6ff7d602498cde51049fd34e3` |
| `packages/mco-adapter-omp/test/tk14-artifact-completeness.test.mjs` | `1243c0d8469c45822432ba884dc8616c4203d43094b896772dfda253b1cc3a53` |
| `packages/mco-adapter-omp/test/tk14-compression-diagnosis.test.mjs` | `4493df8249853517a84410c68e8c78af20213bf1e1b646afd7e9c172ad66ffba` |
| `packages/mco-adapter-omp/test/tk14-e3-preflight.test.mjs` | `2249b1b31cb884bb682b0f34809929e15e8c6ad3cee791dde94c5beff3639673` |
| `packages/mco-adapter-omp/test/tk14-effectiveness-analysis.test.mjs` | `3b5fa36f60be75c9faa76241b7e285e6880ef123d4769569783a61e413f7bee8` |
| `packages/mco-adapter-omp/test/tk14-egress-budget.test.mjs` | `e65802e55a92a014e10e9e5e102dc8fbfbeda414aaef800b9ff26001ce7df697` |
| `packages/mco-adapter-omp/test/tk14-evidence-loss.test.mjs` | `a9c919243564c4a83c02028bc3946b8f68db7e3f9e67922c02edd08cd0886c2f` |
| `packages/mco-adapter-omp/test/tk14-http-response.test.mjs` | `5706125b1e0e2c2d14179ffe534aa180f7e396385983b875481f9e1be683156d` |
| `packages/mco-adapter-omp/test/tk14-multi-original-restore.test.mjs` | `35a91001c084f47550d3d21419537e1a4e16f96251067e2d187c7e8e80d4cc09` |
| `packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs` | `6db650dff9d44ea90f1e9fa7d7ec36197f17739e7024fc84e6f69c3274090482` |
| `packages/mco-adapter-omp/test/tk14-r33-v1-beta.test.mjs` | `a6de9b17b4b5c23a8fc326353ff686459eb636f8630a59dec3812d5b6e4d317c` |
| `packages/mco-adapter-omp/test/tk14-r4-cli.test.mjs` | `fd2e91caa0d0f4b093877ffc6b0814816f0bcabae5a0733f727e237482bff439` |
| `packages/mco-adapter-omp/test/tk14-r4-task-set.test.mjs` | `cb6df62b2824848e7c71692d37e3c6c1162df5300fa514bd826c5b5d84e26edc` |
| `packages/mco-adapter-omp/test/tk14-r41-measurement-window.test.mjs` | `12ad6d6ad7dc26a43c1117630deb533256beb442a634c029d2eba0b397b7d439` |
| `packages/mco-adapter-omp/test/tk14-r43-selective-compression.test.mjs` | `e56a7b02e71c6643320cd802738d193fce3adbe3780035d33b648c4986072ac7` |
| `packages/mco-adapter-omp/test/tk14-r45-task-aggregate.test.mjs` | `0c821d972a296686edfd3088e5f6de37f4d5b25263dda4f5405c0a6c52024e3b` |
| `packages/mco-adapter-omp/test/tk14-r47-aggregate-bypass.test.mjs` | `c5fc7c9d6602fbc265db7059b8bcfd3d1c348c0d92ce85e85f34680e522dba0d` |
| `packages/mco-adapter-omp/test/tk14-r8-acceptances.test.mjs` | `eaa67df80a81979182bd411e2318492be5df62f193b26cff24c92ae94053f52e` |
| `packages/mco-adapter-omp/test/tk14-readiness-proof.test.mjs` | `7cb6d36b13d218771c66787c09414b2f8495652e939bde7405fc156d12cc5ed6` |
| `packages/mco-adapter-omp/test/tk14-real-model-pilot.test.mjs` | `41c4f5a3babf03a91493b481a810942f2bf1a97a18353fc30223ce59a837e51e` |
| `packages/mco-adapter-omp/test/tk14-response-contract.test.mjs` | `9d767d14f8adca7923e0b771652d903f40d4b7aa4a5da5fefcd92c0dfd22f98a` |
| `packages/mco-adapter-omp/test/tk14-subscription-route.test.mjs` | `bb9bf47f97c2aa30e4433f05bf0267ec44040161ee27e0ac8749f382eada5230` |
| `packages/mco-adapter-omp/test/tk14-tool-call-probe.test.mjs` | `548a98c5bcbf937d204f39d49097caadd71cc0611b857a0760eb78c0ce8c1a41` |
| `packages/mco-adapter-omp/test/tk14-tool-result-bytes.test.mjs` | `7d209f07249dc514c917184bcb8a411c370bc45c56af99e36fb44ef5ce0781a1` |
| `packages/mco-adapter-omp/test/tk15-benchmark-transport.test.mjs` | `c039b0e9dd4a31112dce5df8f8a6f9a82ec70f5a75512bbdc9fd5fb22947fa28` |
| `packages/mco-adapter-omp/test/tk16-tool-call-optimizer.test.mjs` | `a787abd783177974467baaa5f43d4b287ecdc74a403cdafc0a017f5ab6cd1be7` |
| `packages/mco-adapter-omp/test/tk17-tool-router.test.mjs` | `59a7e757f187392d40ca8f7ecf2f5e909e4e8212b3fb06b280c6b330d48379f5` |
| `packages/mco-adapter-omp/test/tk18-read-argument-guard.test.mjs` | `ee0b20a217a3a43f8c24b2d82d6cd5059a15f1c8c312e65097e0eadb14c1c1fa` |
| `packages/mco-adapter-omp/test/tk19-host-shapes.test.mjs` | `e4481f59582c315b686e7c427add23e320a00866d7ecbc5c32e30624c6d29dcb` |
| `packages/mco-adapter-omp/test/tk19-offload.test.mjs` | `dd92c2300fcd0016fd6a454e7636d1d1efcd8410f5631822e37803c9570a2c26` |
| `packages/mco-adapter-omp/test/tk20-query-aware-offload.test.mjs` | `44a31b546dcd083f90ed85708fa6f0f9e72c8fc7a290d19223a653bcca4baf5a` |
| `packages/mco-adapter-pi/src/index.cjs` | `550a7a2889c9e3d173c357d34fc3750a8d47a15e826506fa656db0644a2282d0` |
| `packages/mco-adapter-pi/src/index.js` | `7e6f931321b904632ed385bd1a3f5a65f43236084d475220a189f73c7ea6ce73` |
| `packages/mco-adapter-pi/test/adapter-pi.test.mjs` | `8d05fb6705d38d9f1080b24a8f503b85b8a7e52af821e7ccd9039ac3fc80582c` |
| `packages/mco-adapter-pi/test/native-pi.test.mjs` | `5342cefe45f63c4fd63ee4c20171eb15005c0620817f1e592654e654196a49d5` |
| `packages/mco-benchmarks/src/agent-contracts.js` | `314bc2bdf6c664820d409c9500faef08c3c5d154e0fc8e3de48b6018627fdeb1` |
| `packages/mco-benchmarks/src/index.js` | `c159db2fbc1eac483c42d43024412d4f1afaacf22174d0aca3068e3d205c66dc` |
| `packages/mco-benchmarks/src/loopback-mock.js` | `32becbd2d28decb5120278433a682ccdad32f5c7f297fdcf1cdad5eb26bc59c2` |
| `packages/mco-benchmarks/test/agent-contracts.test.mjs` | `9c6d8f7d4103bee7a8f942cbbd0c62f6d9ebb403d6a99da76b2f940348c95a67` |
| `packages/mco-benchmarks/test/benchmarks.test.mjs` | `eea23f1fc2590c0390df9d1b8e93e2b2568634a42f63677d215ebada1fe26ae4` |
| `packages/mco-config/src/index.js` | `9b5a4e3dafac4dccb7f2c5817c0380818057451d247d15241b81f35c18dea289` |
| `packages/mco-config/test/config.test.mjs` | `134743eeba1b4ea5a6fd6d1117d97cd8ff3374a5345fdb8e09638828be1c3f17` |
| `packages/mco-core/src/compression/ansi-sgr.js` | `cd90d0aebc853fb3bb53d24a2a914fdf6a0e5f7de5a0f102992819e9fa585752` |
| `packages/mco-core/src/compression/contracts.js` | `c3c6f2448c825c258a1e476c0420b46d6d75fbae536aa247d7245cca4623df63` |
| `packages/mco-core/src/compression/dispatcher.js` | `e704ca099deaf0240d5ff6e4d25762e8c025b58addd51f933461f874faa797e8` |
| `packages/mco-core/src/compression/index.js` | `265fe2e7942f195604282a59eade3336bc458c5673a9bb570ba0730ce9b76312` |
| `packages/mco-core/src/compression/orchestration.js` | `2bd578192b9b2487c6fdc730cf8045493c85561f612618fcd73daf18bf5fc1be` |
| `packages/mco-core/src/compression/registry.js` | `954a6df69e89e847659907ea2fc20e3df578ca1299a8ed1e7b758d2cf4b08074` |
| `packages/mco-core/src/compression/strategies/dense-lines.js` | `750bc808417fa54b537e91624643b0052f2702e22b30531e0ddd3a46fb43afbd` |
| `packages/mco-core/src/compression/strategies/diff.js` | `8ddb5fa3d1cb6992610a6573a3c6aa11043e961d7f5d3a85288e0a0129a4a0c0` |
| `packages/mco-core/src/compression/strategies/index.js` | `67b6452ea44b59d56ac04df8aa393fa098182c0a1ed07ca75bc2f5f4ff199320` |
| `packages/mco-core/src/compression/strategies/json-array.js` | `572fe6fe15858688dd7e0dcbc032dd58037d93b36e0ec74cd523325a63fcf8d8` |
| `packages/mco-core/src/compression/strategies/line-rules.js` | `5b30d06db76495d59d54a17b59c735890f9be2971659140e4686d5f6a7de6bb3` |
| `packages/mco-core/src/compression/strategies/lines.js` | `6bb5931ec3f4bfdca6a2728c1b06de655e500067a1c2b550db6f4c82fc1bac57` |
| `packages/mco-core/src/compression/strategies/log-build.js` | `4f9a426e65bdf68d50065f9620fd189b4b1bb247ad59ea9c6c9f4a3ae8f2cda6` |
| `packages/mco-core/src/compression/strategies/search-result.js` | `f5231d1fb986274c98afca290acd76c7db175b2a08260c9ed05ecc0f9bd5a65e` |
| `packages/mco-core/src/compression/strategies/set-b.js` | `e749b1132d88c18d83500e47449f447526f9e5b6463f5972e773ba040dbd3a4e` |
| `packages/mco-core/src/compression/strategies/tabular-config.js` | `d3d38f4b2bc9ae312c8bb4773d47ef4c209666af8a8cf297d6e1057ac5c4b33d` |
| `packages/mco-core/src/core-e2e.js` | `2336ba2dee5fb39086adf041ae6eb634cbf98f99ee365322126a8980638c53cc` |
| `packages/mco-core/src/index.js` | `a1c8dd38a365040207cf0e7bbf6061c215d34ab4db60784748d442270f46b9c2` |
| `packages/mco-core/src/integration.js` | `a689e34a92167f9f9ed128c5d00221670fd5a7a57aabde4f1614bcd8514d3085` |
| `packages/mco-core/src/platform-home.js` | `ce0c5d6c972dde7472fccddb0879333f70f232301ccb4cf7738ddf4db15f235c` |
| `packages/mco-core/src/redaction/bytes.js` | `11f9fc995285c02c2adc8f683f0ec7caa53a565ad0d28940773b2261983be816` |
| `packages/mco-core/src/redaction/detect.js` | `b6f1c39cebe0a6b1e0e913c43faba70c284a3435d2092edd6f71bfb1ac2d4117` |
| `packages/mco-core/src/redaction/errors.js` | `ea47fe108775acf9b5c664faf379be83d1583dacd5ad746127a355a3386ffa5e` |
| `packages/mco-core/src/redaction/index.js` | `608d2c5d80d7d9c103f4d74bda242732e9afb57fb4055269a52ee0910061a2a0` |
| `packages/mco-core/src/redaction/json-dependency-context.js` | `82649a3b96f73bbaa18d029476264c024f8100d802a3266cf42bea4be4bf7f4e` |
| `packages/mco-core/src/redaction/json-structure.js` | `969ab47e405109a5506bf76de2ffa4283050156cc43bd4708af483d18fa3b9f0` |
| `packages/mco-core/src/redaction/patterns.js` | `8ba05d11a69aab4dd58a8130eb4703081098e0a5cbccba5e733f577b6480eab1` |
| `packages/mco-core/src/redaction/pem-scanner.js` | `6bda96af2cea5aa0668e745661bf5b98b091d4497d18265ec65560139dedd62c` |
| `packages/mco-core/src/redaction/preview.js` | `52279d52f62d7b4b4dfb5d8aa4b51913691aff47d184ee5f86975947071c7139` |
| `packages/mco-core/src/redaction/redact.js` | `e9d95ba46caf01d1d7ac88418b9b3bf4a5f1e18449c3a01349dc4abf0a60310e` |
| `packages/mco-core/src/redaction/store-redaction.js` | `8e7cbac30e0861f547b2f7e9c5185ec02cf455dd88ac4fdb760c70127193810c` |
| `packages/mco-core/src/selection/chunker.js` | `3991a57754abdf1bbe9b649a43cf5cb00d8193a30081c8ae06a3526d68e8b643` |
| `packages/mco-core/src/selection/index.js` | `f08aa9514672e313e4fcfe35b0921d20a22770b807f2945c1d70ff20d7195937` |
| `packages/mco-core/src/selection/salience.js` | `dc5784e76c9d34fa33ace7c4153cc03e8d585380d4d37e167ca3d659a67e1ae6` |
| `packages/mco-core/src/selection/selector.js` | `feb0dd31b1c690087ca18be91a3c966d7d59e80700abfd42c5dc1f0ace3b3929` |
| `packages/mco-core/src/store-backends.js` | `87023ade35abd1be6798ce1e1f13a2960c1410bcde17c4088d0256f74144baad` |
| `packages/mco-core/src/store-paths.js` | `0efe2a2515a5b80dee981f788ca9b7362b73feaee5539418fc4783c8acb97ed2` |
| `packages/mco-core/src/store/backends/tk03.js` | `b2a698108d1259c6263b6879853e8ec6659d0a49319d3af466ce580eae087a14` |
| `packages/mco-core/src/store/contract.js` | `1817bf656a2814c7b9c1004a4ac55aee501aecd0df311302faefa4c6401d328f` |
| `packages/mco-core/src/store/errors.js` | `6ddd354a56fe2b621694358a0d1b567c3ed045e5d405ccccc62f69cab348c7fb` |
| `packages/mco-core/src/store/index.js` | `a90a2fef70e9a93632d5f87e16bcca6ccc48f0007be2b009598604a4e0893b40` |
| `packages/mco-core/src/store/journal.js` | `5e81c936971a99314ecb43509626035a2e1fcafdd7f65dc9c3185ece2d35e4bf` |
| `packages/mco-core/src/store/lock.js` | `aabc49915e4155c8eb4735b7edf9befd71d9d03ebc9774a54a3eaa668e9eddb6` |
| `packages/mco-core/src/store/loss.js` | `e2f02a9a1a2984d305b5451be95fd33be75a084662cacc6873d80fbfdfcc4f61` |
| `packages/mco-core/src/store/meta.js` | `b065f3616b1de815edd0b0bbacfb11f5367ed6a791ae23e247c5c974213702ce` |
| `packages/mco-core/src/store/ref.js` | `f74fb1ae3bc00c9e77d535ee26a4e309dd05422cef90147f4c59901c63901aa7` |
| `packages/mco-core/src/store/seam.js` | `d663b324a4aa625778fc57594bee7ad1e170ca3eefcaf60804b3c79012b8221d` |
| `packages/mco-core/test/compression-failsafe.test.mjs` | `96ac3192e10a63af1aae5d744348ba33417ac9931fbccbd472539b9e99426edc` |
| `packages/mco-core/test/compression-integration.test.mjs` | `428876bdba6fb404544d8962defe37cebec83bdc00f806e17d66dd7f51f9b28b` |
| `packages/mco-core/test/compression.test.mjs` | `f0f3629d8c17b3969101b752a195e462b99492ae999092eca41d0a3d9ec4bda1` |
| `packages/mco-core/test/core.test.mjs` | `e2344bedd1fbf76455988e355ad5e0156efcae62efb2878c85db4f0c23f801ad` |
| `packages/mco-core/test/escaped-json-credentials.test.mjs` | `ec8622c5e3f6ebf5e34e968e09bbe3c8b883b938d830dc95ef75d0510fe28406` |
| `packages/mco-core/test/escaped-json-json-integrity.test.mjs` | `bfcc8e1bf1579e7c18830860d7ea4b8727d95795165bcf966f270c4acd6badce` |
| `packages/mco-core/test/integration.test.mjs` | `e55ff1ea52f8107a7eaad09c91ed2b0e2e5f91c518c0c1b35c7c29e839f6dadb` |
| `packages/mco-core/test/issue-44-stacked-verification.test.mjs` | `cc585f9fe8c2af5c012363225deaf66f1f578688aebb54f3c6553c57a16db3fe` |
| `packages/mco-core/test/issue-46-stacked-security.test.mjs` | `b9e892239f38d7ea447cb576ffe6a1b14587224de07957a77246acc18677b9f0` |
| `packages/mco-core/test/pem-incomplete-security.test.mjs` | `38c180bb8faaf5143b05e394e624896ec226782d27f189ca11f424a3ac26e003` |
| `packages/mco-core/test/redaction-dependency-context.test.mjs` | `2b168b55ff23fde2063fd57b1e2ae8317fe1869778903769ef0934a0058a3a7a` |
| `packages/mco-core/test/redaction.test.mjs` | `8bddb7dcc758e5dd4ec527a863c5df449e1f490a34e30c436dcca976aa02e083` |
| `packages/mco-core/test/sec49-sec50-container-refusal.test.mjs` | `5d32f9295e8057ea5b86d93c7f051b8e1105fcb48eee4883021d16c9287fc99a` |
| `packages/mco-core/test/sec49-sec50-stacked-e2e.test.mjs` | `ece84f968b90102f0b7e3c055b5640f54e41dc24778fa14bb1e28a2cebfe1426` |
| `packages/mco-core/test/store-backends.test.mjs` | `9d0c07b8720be738198fcb70095df4dee7c4d19b81220137de7def29cd550b41` |
| `packages/mco-core/test/store-contract.test.mjs` | `9e010d7cdf841ba6fc1116b9f3de7cb1e2838b12b5e44a3a84c272f6a8b3461a` |
| `packages/mco-core/test/store-integration.test.mjs` | `87ae7d1ba446ba130c1a1740932b95d1624fb8fd4d8406a6db7465ae20653059` |
| `packages/mco-core/test/store-security-round2.test.mjs` | `19399438daa7d7df0fca5dff3b530c774c888b4709c757d2681d0e236de69433` |
| `packages/mco-core/test/store-security-round3.test.mjs` | `3c63a9297d52e8098ee81ea625574197d3375450bbaf4d7238e3ae2d6420dd71` |
| `packages/mco-core/test/store-session-isolation.test.mjs` | `0e336c51f80a506aa0af57274160f5c7acc0893bfa6239777160894d146762bf` |
| `packages/mco-core/test/store.test.mjs` | `580f44de8f4c0e9e6d2241633650b0115cbde35a3605cd42ccdd466d8498ed3b` |
| `packages/mco-core/test/tk07-benchmark.test.mjs` | `a85bda3ce4a24791f572019f7eaddae6b3d8bc324165326c09f5f6a4bcac3ecc` |
| `packages/mco-core/test/tk07-compressors.test.mjs` | `f09d340ddaf0b97a6da985708180db1dfe44c108639768cb167d9aa9abacf72e` |
| `packages/mco-core/test/tk09-core-e2e.test.mjs` | `da0b66c882266a576d21380e6ec9095e34967cabff34444662b2c10e6aa99132` |
| `packages/mco-core/test/tk10-compressors.test.mjs` | `dd3a676434c1493c730eb89b0b7a9d3e2ba9dcaec84daadaef9b1cc22c0877d3` |
| `packages/mco-core/test/tk12-c5-redacted-pipeline.test.mjs` | `04f0484724111185aaacf6a98a480be5e9da7e6fdafb2137a2f6f3683fcd1963` |
| `packages/mco-core/test/tk12-c5-security-corrections.test.mjs` | `6ab1b8d506d004a33635095ee547f956333d02088adef867cf6fe4d6b9e33fca` |
| `packages/mco-core/test/tk14-benchmark.test.mjs` | `578e1c22d869edc04d97acb394a1bf36c8049167e2b2a23a9e0445d6732db70e` |
| `packages/mco-core/test/tk14-r29-selection.test.mjs` | `ade4b946c277f68a69d65c579e02a405ad94b0dd03a499cd23a892aa9f95642f` |
| `scripts/bench-tk07.mjs` | `0497f906d15b6554e4c7df7f97f801c6e45ca66bfa83d29857ba6e3ef364d1d0` |
| `scripts/bench-tk14.mjs` | `fe69171f24abb9ad2a7469c24c29bf5d77b4a26b6ee816e103210ad7c7683d36` |
| `scripts/build-tk14-fixtures.mjs` | `99e46e3d7ebd62f995099dbcd055927cf58c52a66ec3ecd18df173e2c6c5a580` |
| `scripts/build-tk14-r3-tasks.mjs` | `d8f46b8974f9ca291a970d56ef5184c3437337c260d2201bcee29ba7bf2d3dd4` |
| `scripts/e3-preflight.mjs` | `2283bdbb429a41617e2353a313cc282d53b6a23bb0914633692d82771c9321c3` |
| `scripts/tk09-q2-evidence.mjs` | `2a19851daebc39e31b30ec5d80f40ba66e0f31045619bd12c44f00800096da24` |
| `scripts/tk11-omp-native-pilot.mjs` | `0badedea79507e27b0f4047296e7b4b01a6b80c574f1ceaa5d9cb5b6e2f4fc7c` |
| `scripts/tk12-final-gate-effectiveness.mjs` | `dfe62caa4b8e2442c75e6139d2e65087fe2b797fd204efb93c620f7c27565c80` |
| `scripts/tk12-omp-host-integration.mjs` | `6118612eeeed99694d037aa05932d15855ef7c43c87e066c95332c48be477db9` |
| `scripts/tk12-omp-native-contracts.mjs` | `ce6c706e989d3ceecb8cad5c79fb6fe40fd8abb50e71942522be8fce4538af52` |
| `scripts/tk12-omp-native-pilot.mjs` | `f610ffa6e01ac62e02668e1905937e4591ebcaa58aa1a763f37a269e55bc1f63` |
| `scripts/tk12-omp-native-restore.mjs` | `5cd7836e9b834d8428cb465362e02f2a184c4b17fac6a888a9fb5de7515b30e0` |
| `scripts/tk13-pi-host-integration.mjs` | `0d7ecf6aa95122bb97323f5812b2cfef61389fed45a91c46beef6194b5d1b74d` |
| `scripts/tk13-pi-native-contracts.mjs` | `39655dd6f47b398f0c67347cfc018022abdaa2887612fee57d04f40e6de06218` |
| `scripts/tk14-arm-trace.mjs` | `2a270a6f8a7ca87307ef3d1549603ceedb0282bac3504b59ba2353e1be81fee9` |
| `scripts/tk14-e3-11-arm-budget-acceptance.mjs` | `f77ba38258fcdaf1c6b7b0914fb4a72f3d7a44b5b0a9282cfc16f8ae498d81de` |
| `scripts/tk14-e3-11-budget-preflight.mjs` | `11428269bba99d545e2857623cd0ae0ba4945fd149f1a839dddf71bcde397d5b` |
| `scripts/tk14-e3-11-ledger-probe.mjs` | `4949ec73b003ed7a8ac8864635ebdaded538d1800b6006d9765726b38e28d534` |
| `scripts/tk14-e3-11-live-evaluation.mjs` | `28c631bc488b1f09a968d6825130c2eaed740a554822293f85a5819809c6d430` |
| `scripts/tk14-e3-12-isolation-preflight.mjs` | `1c997c87abf7915e05e50a839dae7cde41bcdedee223367319e12d639b398acd` |
| `scripts/tk14-e3-12-safety-preflight.mjs` | `d27a4dd3d4114e6974a2cac619c2981df96db26cf974ba911d941f1c1f058db6` |
| `scripts/tk14-e3-13-preflight.mjs` | `716c3cfe3689a629bff33d32d383364b0a71a8133d57b293f57c90f43ea183fc` |
| `scripts/tk14-e3-14-live.mjs` | `79711f5638a52eb81a4b194e8fbea9b746631c49333224a05b5aace893717d2f` |
| `scripts/tk14-e3-14-preflight.mjs` | `a725817a90b97b57edfde6285c31cd8cdfa53a8fb4df3bd2c3729575503acbdd` |
| `scripts/tk14-effectiveness-analysis.mjs` | `5d7c9c95ebe04930ab7e3dc404652da508a140292ff76268ad28f99c7ce4fb9c` |
| `scripts/tk14-egress-budget.mjs` | `bdac8039e54733a3fe5185db2d96ecd8d3af04d2758de6aee7650b6527319b6e` |
| `scripts/tk14-evidence-completeness.mjs` | `4cc8e8ad379afba9f24d6bb25fe0439f039cc0499fb2747ea7aa77f0fccddd4a` |
| `scripts/tk14-http-body.mjs` | `7079eaf0eb2e1c5335e39d93ff5a251c88e048dadc952fada89d188495c01233` |
| `scripts/tk14-model-capability.mjs` | `562f02287c46819544747d82a32dafc40676035de391aca7109c7cf40c879b37` |
| `scripts/tk14-r14-autonomous.mjs` | `45cdd8ba3779f52ddf768b2da1534cb27c740d812bb0974aecf9036fed8667d9` |
| `scripts/tk14-r14-egress-analysis.mjs` | `44316d60701f3eca89eaaa6d7ae941c224117bb5d68295fb0a0cc5088965a39e` |
| `scripts/tk14-r14-metrics.mjs` | `f92ed52ed85f70947fdde603ba1063f24f5d048d108399c325dd9b854e21edfe` |
| `scripts/tk14-r14-task-fixtures.mjs` | `1e8b90fab91fb36d6607492dcb1650b9d727a6ad0567d66ab0ab417badcad983` |
| `scripts/tk14-r15-egress-coverage.mjs` | `f565a948ec9964de2f05564be0c3e30373e4a95c18376d5997a1641489911ac7` |
| `scripts/tk14-r15-native-provider.mjs` | `fc8749046fd0ba4e37d3bf2955470da93295bc0d2fbf9635d86c147176385837` |
| `scripts/tk14-r17-runtime-guard.mjs` | `14e9e6d4bea7e88242ab4034bc3da52cc72a9e70151868239cb26320c53d14bd` |
| `scripts/tk14-r19-abort-forensics.mjs` | `d369f12a71f4a5ed8a2656e398c0c2bc8f58ad3b192a64b3f75c23abc7fca66c` |
| `scripts/tk14-r19-abort-scenarios.mjs` | `0d3907340ea51c5dd536cc0081137c3e790bc063b35f405cec299c7ae0b58728` |
| `scripts/tk14-r19-usage-confidence.mjs` | `e4c1b6caec0e5578556cc25ede975023ff457fdcc217ae9422769c0be01f15ed` |
| `scripts/tk14-r20-harness.mjs` | `25756cea9c86728f47045b4d604cbfaef6df3fe2c84e857a259969b056d291d3` |
| `scripts/tk14-r20-offline-acceptance.mjs` | `cd757147d9120373c322e7a820c981d8bbeb2a960812e4f5d7cc840cbdea0146` |
| `scripts/tk14-r20-protocol.mjs` | `21826f3905d3e432280e8c5950b1c92e6a35ee47a950f5fc0e6a1c5c1ec74529` |
| `scripts/tk14-r21-pilot-plan.mjs` | `310312ca687b5be3dfa68a0c8f9d75dd9ebc29ee8a5b35169cac358f6493662e` |
| `scripts/tk14-r22-compatibility-matrix.mjs` | `1ce0cad3b0a8694843a65535c00f3d4532d6552df12c2ae7b6e843ec96fdcf30` |
| `scripts/tk14-r22-install-plan.mjs` | `0368493efa741631464867d111784d57806fe75dc597d9afe1d77affba9120e8` |
| `scripts/tk14-r22-isolation.mjs` | `2d14f328512f446207d6f0d6eab3bd63c1a58dbb07d8f91e867e38fc737800c0` |
| `scripts/tk14-r22-native-acceptance.mjs` | `d7230aaa83dcd9553bee9aa6cafe8e075c233339fc9c2c3e5ef49d5c99c63a04` |
| `scripts/tk14-r23-native-qualification.mjs` | `ec04aa1cd2c63212cec9dd8b9a657cce4f7688ab449b716168cc33f2fa63a835` |
| `scripts/tk14-r24-analysis.mjs` | `c82a0cd982d0aed0577797403416204cdd47cce286b7ad75506403b5647d7059` |
| `scripts/tk14-r24-evidence-freeze.mjs` | `f4c0f08aea799e32c616cc569b2013099816347dabb53715dce91c045a824444` |
| `scripts/tk14-r24-pilot.mjs` | `5d647cbcc11e5536ac75c3aaf7057c745ad48a0c4fcdccc101ce539a2a4ada4a` |
| `scripts/tk14-r25-benchmark-plan.mjs` | `02a5599c1f54f3d5c3a8d1ed8356b3d89d4a98f3ce7ba32da6a821e6d7d56526` |
| `scripts/tk14-r25-consumption.mjs` | `ce86c83e666c14b42b82f2886cb39cea99b1afbda59f987e4f2d4b6abd8cf6be` |
| `scripts/tk14-r25-effectiveness.mjs` | `e4976686f11d4a439bcef82c53699d070d342fe139adaa9880a460d8c8ec1cea` |
| `scripts/tk14-r25-process.mjs` | `7a47edad41424ea9aeeb9b4d2b48f0ceba5e7683442ca3a482209eeb256ff1ec` |
| `scripts/tk14-r25-reanalysis.mjs` | `5694d1a29a8f48c2d41cf195b225ec4187315b384c965e682d14ec83dd0fec61` |
| `scripts/tk14-r25-recovery.mjs` | `6e8e19c0808501a15740f9128ddbcc87ff4cdefbd877ab5877015db58690a61f` |
| `scripts/tk14-r25-runner.mjs` | `b480af3a6c70565230424fdac5553fe63876bc3c2a84268b5e2584abfa19bfb2` |
| `scripts/tk14-r25-stratum-probe.mjs` | `66e488dfdfce4d9bacea26cab91464ab31b1352158deee987646f07caa8f32bf` |
| `scripts/tk14-r25-study-analysis.mjs` | `553687f1d6b9d16771ac7028c29e7dcbff910a97e1862874c1aa201f1d600fcb` |
| `scripts/tk14-r25-task-checkers.mjs` | `5b2081154fddee12f129286fdb7c517744b217c188b1c163ba35d1ca61e1336f` |
| `scripts/tk14-r25-task-suite.mjs` | `1bcb526031aba6142502d5f1c48167aa0f91dfae0cce5c51d17717884694d53a` |
| `scripts/tk14-r25-validation.mjs` | `0ea677f84716c310b7d40d99a77d9909b13b03fefb6b6652daeb3382051cee51` |
| `scripts/tk14-r26-archive.mjs` | `7e2a200b953f1938b991c616afb1661d8b0bbe2dcb109c7111fcdc8b8e6dac8d` |
| `scripts/tk14-r26-checker-controls.mjs` | `932b63a88d69608a00191af9e7ea462a004623f90ac6aed1cd562f6bdce4f95e` |
| `scripts/tk14-r26-flake-order.mjs` | `f2c3ee5192e166def8f1f125928fcd04311f08e91a590fcc7c1ab852bbdb7fb6` |
| `scripts/tk14-r26-pilot.mjs` | `002458f4e71102d050cfd8f2483eb5c7b43777a7c841fd1736cd194f3992b612` |
| `scripts/tk14-r27-budget.mjs` | `dafb07755c9c8971082f00d33c4a06ed58bf114d192997b077f2d657798bb454` |
| `scripts/tk14-r27-controls.mjs` | `3eed3d53378fd474a5985977cc539fb15a0411e8cc497fc3fa683c56b4f1c778` |
| `scripts/tk14-r27-protocol.mjs` | `f8d243b9b96c444ab7e6e7a4dc131b3705adc0ee048037293afaae81137b870b` |
| `scripts/tk14-r27-readiness.mjs` | `d5ebbcd0eaae4c9733dc9b0b9b101c4ff41a55db3c11370915eeda8fa10e3dc4` |
| `scripts/tk14-r27-runner.mjs` | `e7de7cefcd4a9a2ca1c5d7ffecf016609380171ceff2ef645cf7bb20f8a9b67a` |
| `scripts/tk14-r27-task-checkers.mjs` | `94ee3da419da8a8f5784f9e2e5c216e71769f0a8685a6cb2d2dcaf5c3866c489` |
| `scripts/tk14-r27-task-suite.mjs` | `06790d9d0f44e3023aa282def580e5b6474934a477e8416bad9d671dcd9ccfee` |
| `scripts/tk14-r29-intent-probe.mjs` | `b06e6babed07227be89651cf29dda408c9c1bbfd273d81012fddc353439894da` |
| `scripts/tk14-r29-v1-native-acceptance.mjs` | `8c65d449f94fd09741459b3b5b6ec6c854dba1172990c0be91743c24e419c5d0` |
| `scripts/tk14-r3-offline-acceptance.mjs` | `d4b6f137d03bd63ba36f9cf90218f1e1b077e674892a8d8faa8b0bde2028046b` |
| `scripts/tk14-r30-preflight.mjs` | `a0941984c39fe67016708b11682a914dffa1668ee5ee47eed1b136697e63a47e` |
| `scripts/tk14-r30-schema-bytes.mjs` | `fbddb76828a3475c67ccdc1088ebab28bc93b3db85688662e3cca59471e56b4b` |
| `scripts/tk14-r31-a5-offline.mjs` | `84022824ae8fc2140f36af828bcb2f2462c9a10c6803a2ec0c5c16c559459384` |
| `scripts/tk14-r31-a5-preflight.mjs` | `f5709b7db0789e31ce76c555645d15befd342e54d527d8e7e9a120a5e706f0dc` |
| `scripts/tk14-r31-a5-protocol.mjs` | `197d8a2ea3681d23daa1d7b73d86001d69c0d4a7a9d030ddc8abb6987d3d5ef4` |
| `scripts/tk14-r31-a5-window.mjs` | `6dd92729ac788d1e9358a3f5463558d399d0b347fc91a248b2f839786fb328b8` |
| `scripts/tk14-r31-disposal-probe.mjs` | `6373abaf9533f1c38599428deed9b0305c7dd24df8bc124e185a2153aede9db6` |
| `scripts/tk14-r31-preflight.mjs` | `2bc65d9cbea9a2432ea3ce1e2b56db6c8270f84098ea331c2c20e5efe8ea1464` |
| `scripts/tk14-r31-protocol.mjs` | `48aa52717d45cf79e281611a06a75693496caf90741e68ab06a517ecbe81bd14` |
| `scripts/tk14-r33-v1-beta-native.mjs` | `f231f49f25793bcb83b3d0933b77be90c1d621922e9466571dba739f363cd484` |
| `scripts/tk14-r34-b2-blocker-proof.mjs` | `22da4d3ebbfc574ad5b004feeed9adea4cd663fee7ce278320a6e037668bb8f2` |
| `scripts/tk14-r35-local-beta-live.mjs` | `e4a5519ced88a2c4680216b75650dc0b7a347a0d7919c4f1afedf4014cc9bf42` |
| `scripts/tk14-r35-local-beta-native.mjs` | `d29aa1f2cc24c8a158da1fac5a05fd888932b499e4143d9f6e211d5bdc487da2` |
| `scripts/tk14-r36-live.mjs` | `b37b43420d891a55ef0f98acabcab91a1505c30704fd8d7bdd1aec6411076042` |
| `scripts/tk14-r36-rehearsal.mjs` | `e2047c35e70781151ce9857c387e048192f2ca5dd72999c59f8efc237ffb2729` |
| `scripts/tk14-r36-tool-calling.mjs` | `6d28274e8d368416c013b78b0d78640a9e57f058f7a3ac50fdb93ce13b03aea1` |
| `scripts/tk14-r37-rehearsal.mjs` | `29b5a47d112ebf25a53c7f22121c3301f8036be7e293bba2fe769909f721d6a0` |
| `scripts/tk14-r38-adopt-release.mjs` | `ebf0fd39b8031f477b2b98991c552a96c205172658566c90afdebb93720baebd` |
| `scripts/tk14-r38-fixture.mjs` | `bc5f8b437bcfbe02ee341b667739ba452bbbb283040a1599274d9c4796d9bb93` |
| `scripts/tk14-r38-journal.mjs` | `b38de076d15c0de44808697568925d549467efd8223c4de29160fd6523d436ae` |
| `scripts/tk14-r38-rehearsal.mjs` | `b771b2a903065fb240be755f0e738b36d91ca178acd94159b302200618e43d7e` |
| `scripts/tk14-r38-release.mjs` | `000d5465b8972e266198876fe6caf05329727518440cdccb51df9200189d6a14` |
| `scripts/tk14-r39-adopt-release.mjs` | `7feb6c69c84230165ae78a3d1986aaa79ff43f1294f8051f7b421d4b929485aa` |
| `scripts/tk14-r39-guard-relay.mjs` | `e78d10dc2135deac2659c57faf214a821d56b74e817f7f8aed5463dfaff18454` |
| `scripts/tk14-r39-minimax-live.mjs` | `a88b8d7dc447ed854f08cae46c4903cdc0475891359a72e2205de43fe31505e7` |
| `scripts/tk14-r39-release.mjs` | `29c7790aa8ead2212556553b795f293ac71dec37198e3e03b1192c510bff3000` |
| `scripts/tk14-r4-offline-acceptance.mjs` | `4cf030bbde8f359251c99616cbc814084b23b414933bf0bb15e73303d3c2921e` |
| `scripts/tk14-r4-task-set.mjs` | `26616d03c5fd357b2a3e09d8cd22830fae7262c7394475459a643cba94fdc461` |
| `scripts/tk14-r40-adopt-release.mjs` | `0004b753cf27808b495739878c01a96d7b77aca0ba025173879372113be34737` |
| `scripts/tk14-r40-guard-relay.mjs` | `9370615bac9336730c5a99241ac08d078eb995819a682082fcea09a065130477` |
| `scripts/tk14-r40-minimax-live.mjs` | `bf3733668bb7b3a4243e83394972cc23398738fc7ef6284e4b88f194970cf7ce` |
| `scripts/tk14-r40-offline-net-effect.mjs` | `7678f39b21572f73217a7c60f94f6bb5f7fbdd2d918ebec30743dac4ba99ee09` |
| `scripts/tk14-r40-release.mjs` | `5857a8759fb2430634a20f09b0d1173f98582c6b7f9818d7929d007d67be7425` |
| `scripts/tk14-r44-adopt-release.mjs` | `336eede56f7150ad75b32ff838cde32aee93d495b963a84545615e20cfcfa299` |
| `scripts/tk14-r44-fixture.mjs` | `c95bac398b8f58b971c2479bee6089c031d9cdc2d956155ba328505ae0c46bd3` |
| `scripts/tk14-r44-guard-relay.mjs` | `38d476ab27a7fc95e8b4d04e45e42b32d8d43e0a60871842284ac1be7b9c9f91` |
| `scripts/tk14-r44-minimax-live.mjs` | `43651d6cccd60a18dcddb44b9b28e16a2575ef0970dcce7afa326524ff2456c6` |
| `scripts/tk14-r44-net-token.mjs` | `5bda020f85e7afe783d57b0cfeae4971fe43303a82f8b63b0c25ba6c65c3d1e1` |
| `scripts/tk14-r44-offline-preflight.mjs` | `847e6fc2ceca1b99e587a9769c6fb0dac743421a05b050957e8121b153d63aab` |
| `scripts/tk14-r44-release.mjs` | `381b1acb3541ee1c49a5f24e9df5618db381a546533d886e835708505009b441` |
| `scripts/tk14-r45-adopt-release.mjs` | `011139b4ff2831312a5b87d826ffc1e0d3a096f982026485cf92af3c18877b12` |
| `scripts/tk14-r45-fixture.mjs` | `2554d76c18cbeb3604bdff2f210dd3becea100df1b3a2f910cc8e66de7d7dc22` |
| `scripts/tk14-r45-guard-relay.mjs` | `d386dbd8d385c29b63e89ede906fc99c0995d36764e1248dd6cf3ed39f52efe0` |
| `scripts/tk14-r45-minimax-live.mjs` | `1ef3d1917b01416e4a47110e157a331b347be8badcbb43fa7e1c0288b378ef82` |
| `scripts/tk14-r45-net-token.mjs` | `da22dc5252abb1365275d8d0724360202ff7fceeeb721a7e5f18700177625145` |
| `scripts/tk14-r45-offline-preflight.mjs` | `b835746bdd2203db1d72b7f1a220d54d7511595ea9f702647a642b0f76cf8b9c` |
| `scripts/tk14-r45-release-binding.mjs` | `64d4de6b5b62f11d97c3028f8f0cf13124edd14477905b789b11d9afb3c95849` |
| `scripts/tk14-r45-release.mjs` | `d76308db7596e34f92cafa14ae13d2bbc481b4fd0a273d88c7858e097586cdb6` |
| `scripts/tk14-r46-adopt-release.mjs` | `d49977acd0fced11bd3054c253edf0b361ac5c553393cba19788fc49eec7bc47` |
| `scripts/tk14-r46-release.mjs` | `5b43c17d6e6f01f630a61ec2e8a6058cb6787c7c4ae6384da36757a32884909b` |
| `scripts/tk14-r5-readiness-repro.mjs` | `df6d121b7c21f40a0ad29e7ad3953fe90c11459ec1b0127e364b97fa26ed7611` |
| `scripts/tk14-r6-tool-call-probe.mjs` | `a5aa2908d8311d3a86367ec9aa060abd703280784e8d99e1613cd5144e3c30d5` |
| `scripts/tk14-r8-controlled-comparability.mjs` | `69a77f48f7d535d8cadb139e89696ad40bc53434d20a3b8d88770b6a1c409f38` |
| `scripts/tk14-r8-native-multi-original.mjs` | `670af9687d17e4da467aa469fd1e5152b9b7db7746372bf1986362c9f6a7b59e` |
| `scripts/tk14-response-contract.mjs` | `27680b326ce20b247e171ed7932d9330f9527449668ed5e34ad2804617ed33c0` |
| `scripts/tk16-optimizer-native.mjs` | `3cbff37d777c95ea048f074a29e513c80c27759645ed387c8a4363290d404fe8` |
| `scripts/tk16-tool-optimizer-replay.mjs` | `f1b0f32856c849efe6734a5d0e627f3517aff1b941dce41e2e515ef7572f0319` |
| `scripts/tk18-read-guard-native.mjs` | `631872bff6473c2cbcb82cadad4953df642c0fa237fd4e8d05f565e1e4637ce3` |
| `scripts/tk19-offload-native-proof.mjs` | `813ed50efcf629bca03f16ea9035738fd9f72b2f52cbfd0c1622f13118986b1b` |
| `scripts/verify-tk11-omp-evidence.mjs` | `0c540aad9a272c3ba0976810c2f498d753e7cd5ada647500c4ad5b0e75dbc445` |
| `scripts/verify.mjs` | `1a4c2088c28ea080db447a42275c7264d384f42c776810c3470eefe9262af386` |
| `test/ci/ci-matrix.test.mjs` | `97f30c8cee63eae8c3503e88529ace5acded6f91e18560dfa89fca1f077f864b` |
| `test/ci/runner-selftest.test.mjs` | `4ddde044165291e78f65b783a9c2c5cd86f989306e455a8ae92ddf1e49f5f373` |
| `test/guards/dependency-guard.test.mjs` | `f0931ef7ea6efa8ccd61c1ca9389f77da57b2dee81894c9c4aa5951666dd74d8` |
| `test/guards/toolchain-guard.test.mjs` | `86d308eb17bafb190cfafaf32c9ae7dad440633b0e648e11b4d25e2ce99343f3` |
| `test/integration/tranche1-stack.test.mjs` | `a2edd9bdc6a3e5221df749f377d6d64c234997aa13c60de57ba12ab2aeb8a854` |
| `test/node-ansi-benchmark.test.mjs` | `e9291dbe3a0d2eee11364e04b6c0c93655c615e11d55d79722220364e40dbbd7` |
| `test/node-ansi-control-chars.test.mjs` | `4b3d8fd057fcf7f48cd342381fa59e4ec18e60ca12ed3283f89b8d6c35d77647` |
| `test/node-ansi-recognition.test.mjs` | `b44ef2655db37ef9e06b7ea462f904b9985c6bca445581f999067359740e57a7` |
| `test/node-ansi-security.test.mjs` | `b52db30e8a260ca908cbe78ed945483979abd0f5c8fb684fd4d3297824712f72` |
| `test/node-ansi-symbol-failures.test.mjs` | `b5c6d4f1f5ce7218679bc8dc2259fee669d7aea6a6b6495b075328ceda891c8c` |
| `test/node-spec-failing-run.test.mjs` | `4aad87d67b658939dd8223c4292a20c8997a57941a4a990826f408081c3fc9cd` |
| `test/node-spec-log-recognition.test.mjs` | `b74e881596d1e7e51e215e5282698434c0ad054f46506b2f8a94a5f54e28c839` |
| `test/tk07-audit-detector.test.mjs` | `0ae351b1d3804dd6b8ee6b333ecbd3ef477e661b909d4d9f6644513e5bd17cde` |
| `test/tk07-audit-elision.test.mjs` | `b15ed5c2e1d9739b6a0e22da11ba9b902ee12417246b3804a7de3f905644ab80` |
| `test/tk07-audit-h4-pem.test.mjs` | `bfa3e8e53ad402784502364bea0ef46186632cf1fe685a70c5707449e0e005f4` |
| `test/tk07-audit-redos.test.mjs` | `24ff3645f6f5bbb8f6dddef0bb7d0df0ed8d188f98881a7e483603cd0ac393f6` |
| `test/tk09-quality-evidence.test.mjs` | `56dc66b56f408a7df01d8dd18a33e97a0a817986670e4122f359482cc95cfaca` |
| `test/tk13-pi-harness.test.mjs` | `b6db5945e195f7e2bd565ce63ac71cbd41ceadb20102cd40b449f555e7cb1127` |
| `test/tk14-e3-12-isolation-and-usage.test.mjs` | `2e922a5d4f9ee51799516ff0e83d1ad02f264650c1653d7d8c07ed5b948610d9` |
| `test/tk14-e3-13-preflight.test.mjs` | `54635e5334c3fc08b3f1f33f46da57f78e98ae839201a0a1de99f74aefc39e40` |
| `test/tk14-e3-14-live-binding.test.mjs` | `7ebef00a749acc39580e73ebdf298c776438ee55660020e5b763bce9f56ea72e` |
| `test/tk14-r17-runtime-pin.test.mjs` | `4db2be51297a3551f1e4d2c416189deeb46eafd973e98bc8ce2feb9bfa207cb9` |
| `test/tk14-r18-probe-and-egress.test.mjs` | `ff64b661f49fd321943a482aaccff615c7e7f95f6a99a7b94761cd1268dfb21d` |
| `test/tk14-r19-abort-forensics.test.mjs` | `bceb9cb67f63ccd6cf5302e471d26d2a5bc3bb537ef7741af3965e31f4a4d1ec` |
| `test/tk14-r19-abort-scenarios.test.mjs` | `86d1a7d2b5ec81e174426f5014b3496948b0b84dddc1b23dc090d462e9ea3467` |
| `test/tk14-r19-usage-confidence.test.mjs` | `40b745a82bb52eb6fa78e2b3d5587cf537c5483c629d9027eaff471f725dd15b` |
| `test/tk14-r20-harness.test.mjs` | `54a9d6371aa7939534179791a8c086b1d8999c749aae3c776608a8d5c86681a1` |
| `test/tk14-r20-protocol.test.mjs` | `aee332585d568948346b9d45087914cebe1f70783819992733e42917c3fa80a9` |
| `test/tk14-r21-pilot-plan.test.mjs` | `a6cd9d17213ab082fbf95a959ed7bd45f84dd1fc77522ed92c64fc0f0c0d8015` |
| `test/tk14-r22-cross-platform.test.mjs` | `bc920f0451661ab9a0e73382d4cc13f753c4931ec7ba3ac40f20cfefc4decdea` |
| `test/tk14-r23-native-qualification.test.mjs` | `c0a210ab46252176338fba5a2996999e8fa8a80b1c4e981612f09db75f603f65` |
| `test/tk14-r24-pilot.test.mjs` | `25ae1ea035261efc76577c83169b03ce336a8e178d1164123c27a7b69721624a` |
| `test/tk14-r25-benchmark-plan.test.mjs` | `ae282357436ebe21a965fadac4540a07daa7fc1605bd8bae800026d7dcff1c01` |
| `test/tk14-r25-consumption.test.mjs` | `1a26282b94d22269ab5946d1ec9487c3a7edfc242947779216c45491098fd433` |
| `test/tk14-r25-effectiveness.test.mjs` | `5d9cbddad5ea6b66cffcf48208397d150888c670a704d5852bbbe1416a9c111a` |
| `test/tk14-r25-harness.test.mjs` | `4e344ce24e443a4ed4eff9a359bb44e1f830b6d71ba4bfc2a53afda6c561eed9` |
| `test/tk14-r25-process.test.mjs` | `704c10807cc160f26fa53202a06b84098edecb85776191315e3caa2cd8d1c259` |
| `test/tk14-r25-reanalysis.test.mjs` | `83ea35e75326b550522625015801f55dd6411288eb8debfd2d200e54d3223fa3` |
| `test/tk14-r25-recovery-scenario.test.mjs` | `036df377b8d71dcad4e57b5fa965fd7acdf61296ccf74b5d7bc0da5262f91052` |
| `test/tk14-r25-recovery.test.mjs` | `9216b3945c369afb55acd363866ef35d089861260859e6a0fc86998230ee8cd3` |
| `test/tk14-r25-study-analysis.test.mjs` | `94b3b1aae104b5ff8900b508113354a7573c14c521bdcf34d81a52a87e1fd4b0` |
| `test/tk14-r25-task-checkers.test.mjs` | `d4a23d630f7766c6da251ed9e7034cee99e5587d568f22314506edef2f03beed` |
| `test/tk14-r25-task-suite.test.mjs` | `f729b83baf2fc9dfee97fe08706113488ec21c88d48d821ea96087339f84e648` |
| `test/tk14-r25-validation.test.mjs` | `81c184f9f40c7481770b60bf83f09992396488cd176a660d0ff89c0453f88bc6` |
| `test/tk14-r26-interruption-gates.test.mjs` | `567189a3447df08da0c5c1313603e3d95316df7bb8996d4b03e43e0904748ba0` |
| `test/tk14-r26-pilot.test.mjs` | `bf90aa236d76992675f33371f9fc097273c13f4fa674d50470e7394144605060` |
| `test/tk14-r26-recovery-gates.test.mjs` | `ba1b72461edaa024fc6cfc24bf4d25bb57c611059346e08480268dd4273fa250` |
| `test/tk14-r30-protocol.test.mjs` | `1390c483050b2161b07acf97a34c5d6f7606256a108a514ec15d4d344d5a136f` |
| `test/tk14-r31-a5.test.mjs` | `19366c9cab4100c4c98d20fb238bf28438bf27426357c1103269f1286aee509c` |
| `test/tk14-r34-b2-blocker.test.mjs` | `6a120f467597f3a123d1bbb14bd5dbd7365dead68c3358b6ae84ba5afa53c4ca` |
| `test/tk14-r34-beta-cleanup.test.mjs` | `4cc96ab8bb65efda4b6dcc9e0203a0bc1f6489609fc06154f4d02f1580a5ce71` |
| `test/tk14-r35-beta-freeze.test.mjs` | `c77f20cd7c19a214a91d0cd2e8e0453d91fa754a1d590bb499f8d4acf8b2d240` |
| `test/tk14-r35-local-beta.test.mjs` | `8537b16897ade25fec7c8d778a9fb81f003f723fdeebf6a9d0a383d49957baba` |
| `test/tk14-r37-live.test.mjs` | `b4838ddbbe561050707bcce34d7920be8a835493261e91d7dc8313c52794a181` |
| `test/tk14-r38-lifecycle.test.mjs` | `9f1d6a901329eafe87a3d178ef58370c791f30ee2ed618c742ca629c2ed4c19d` |
| `test/tk14-r38-release.test.mjs` | `af8fe9fc3da942139b63cbd88be69580e56010fc07f38ab146cc80af8a75cec8` |
| `test/tk14-r39-guard-relay.test.mjs` | `4c766d944b828e4368bd6533c8b710b241e333831538977bbd9314e2d15fdd40` |
| `test/tk14-r39-minimax-live.test.mjs` | `389a4c55ea713a5f7da48f4c09514541acd767f7db9b9425c1fe84dd63743e4e` |
| `test/tk14-r39-release.test.mjs` | `10d589138572fa92bb99aeed29b65ef216e0cb6d9bab48b9c8deb168f9c41a1d` |
| `test/tk14-r40-guard-relay.test.mjs` | `a24c2b6e0d20196d50aa4fec640a802c0b1f2d711c214b52944e15f6848c5f95` |
| `test/tk14-r40-minimax-live.test.mjs` | `a661ec398c454d8b7c3286a69dcb414d4106311dae39402a0ce326e83cdb6354` |
| `test/tk14-r40-release.test.mjs` | `43e2a0746c2416c1ba91b3a715608a20bd62137b228595e987cbd26676577149` |
| `test/tk14-r42-offline-net-effect.test.mjs` | `dde55c3137b4609bebfcf5bc45922ea33e26bd011eddc5497595eebeeed94ec8` |
| `test/tk14-r42-usage-presence.test.mjs` | `1eb51d811a446b08794bbc22f8d68dd76ca79d82e8dc87a382909d3e4ea59fc9` |
| `test/tk14-r44-guard-relay.test.mjs` | `bf9a4f8b0aa818581765235fc880d41bece756a55e4fad9dae49312790d0e246` |
| `test/tk14-r44-minimax-live.test.mjs` | `691eb3cf9dbac5778bbe7f99edcfe3a07018021f09af01f39e942c15006b7102` |
| `test/tk14-r44-net-token.test.mjs` | `b6f027f846d747aa3137561250b850f3f49b7e5e0cdd99b4ac96720bebd99bc4` |
| `test/tk14-r44-release.test.mjs` | `aa52e1a7e3cd48e26ca6bfc4e20dc63d3b067ddad56bd048230debb6d44f813c` |
| `test/tk14-r45-guard-relay.test.mjs` | `9547882b75a6f48d06991a29cc070764f1eb174890f924e690942b7035c29997` |
| `test/tk14-r45-minimax-live.test.mjs` | `bdc7350e3b2c575b0c31f0b28ef4d79e835ef396c7354553485f4495837be351` |
| `test/tk14-r45-net-token.test.mjs` | `24cb4e518e76e62f70bd75467e920ef8514ade821f80868a8defd96e5f87f1e1` |
| `test/tk14-r45-release.test.mjs` | `2952db2d818e223b4029c16bf2d5ea5ebbd3ee93dc9e822d2cc4bd8d96a23b28` |
| `test/tk14-r46-release.test.mjs` | `f6e30055acecc5080005cb8d24fb36c2a1fbfd5c7e662775945469459fda57f9` |
| `test/tk14-r8-mock-contract.test.mjs` | `1358f4cc17b6489d7722b98864a88ad9d98eb8e822c0aa6b0c891fc296e1dbe5` |
| `tools/ci/generate-matrix.mjs` | `91ca84397d808cc8f87ba81612bacb63c0b4d3b920b3c00090310a6ed2a8b07c` |
| `tools/guards/build-node22-baseline.mjs` | `08d0ded1a0032e0aa8ae2b1709e3c659cbc78cda956290a32f6cd7cde77b6bbe` |
| `tools/guards/dependency-graph.mjs` | `b0f10c49eaf7b4c1dd8efda234e99054a08808a3eb82ff639b5301520bc488a8` |
| `tools/guards/introspect-surface.mjs` | `fe6a38d6073459beef2e341bcd86e4adc1c19bc240688e39129604f69e22f67f` |
| `tools/guards/node22-builtin-baseline.json` | `5d97e4885ca91955e7e447d82d97e522faad9a323fed06faaa784ec3cfc3a8c6` |
| `tools/guards/toolchain.mjs` | `a34461cf274d107be97d68e2f0cdb41286293dad209723250dfb31275bb2bbe5` |
