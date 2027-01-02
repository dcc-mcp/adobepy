# Changelog

## [0.25.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.24.0...adobepy-v0.25.0) (2027-01-02)


### Features

* **after-effects:** support property-path keyframes, 3D/separated dimensions, and removeKeyframes ([#191](https://github.com/dcc-mcp/adobepy/issues/191)) ([7931eeb](https://github.com/dcc-mcp/adobepy/commit/7931eeba3237623e915b69ca5a5e6456cf381369))


### Bug Fixes

* **after-effects:** keep CEP host dispatcher.jsx pure ASCII for $.evalFile ([#188](https://github.com/dcc-mcp/adobepy/issues/188)) ([db3b8fc](https://github.com/dcc-mcp/adobepy/commit/db3b8fc7ee8ed7167c951df4b905b8773b781cb7))

## [0.24.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.23.0...adobepy-v0.24.0) (2027-01-01)


### Features

* **after-effects:** add read-only effect catalog and property tree discovery ([43c5eb0](https://github.com/dcc-mcp/adobepy/commit/43c5eb0a305c81c22cf2df1af1d57b9fad8c228c))
* **after-effects:** expose discovery options and generated app declarations ([48bcde8](https://github.com/dcc-mcp/adobepy/commit/48bcde857a11788b6bc3610239c0aba4fab50af0))


### Bug Fixes

* **ae-discovery:** require verifiedNamedSegment for named root canonical path ([3896dc5](https://github.com/dcc-mcp/adobepy/commit/3896dc5ca581cf957a803af937f34d680b4b17ef))
* **after-effects:** bound discovery enumeration, detect slot errors, and cap error source ([a39d64c](https://github.com/dcc-mcp/adobepy/commit/a39d64cc2c7b728a79546699cbb78ed3c1d1eb18))
* **after-effects:** complete optional discovery filters and shared read budget ([e9bd242](https://github.com/dcc-mcp/adobepy/commit/e9bd242ded0fb1f95d1d8491a07b5fd8921803e4))
* **after-effects:** deduplicate get_effects and bound depth-limit probes ([3343d24](https://github.com/dcc-mcp/adobepy/commit/3343d24986e19ee1a1b117a77a9816ced4ef7b31))
* **after-effects:** discover extrusion options and surface named-root probe errors ([c39d888](https://github.com/dcc-mcp/adobepy/commit/c39d8883cdd410e65023e52d1be8405949f0d2cf))
* **after-effects:** enforce tree-wide read budget, strict identities, and verified root paths ([599f8e2](https://github.com/dcc-mcp/adobepy/commit/599f8e20a6abc187a5d1b8b518c9f2066913b185))
* **after-effects:** validate all root named-group probes before emitting paths ([7fdf8ce](https://github.com/dcc-mcp/adobepy/commit/7fdf8ce43a1d076eb35879e8707c8830e3b4161b))

## [0.23.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.22.0...adobepy-v0.23.0) (2026-12-31)


### Features

* **premiere:** align component keyframes and detached HOLD fix onto 0.22.0 main ([9f696ef](https://github.com/dcc-mcp/adobepy/commit/9f696ef9e26386a31bab41b1f6e6b2d472af14c0))
* **premiere:** list, set and remove component parameter keyframes in source ticks ([5e667bc](https://github.com/dcc-mcp/adobepy/commit/5e667bc940ead42cf0659312bbc1b624d98a7d04))


### Bug Fixes

* **ci:** classify docs/distribution-contract.md as portable scope ([6df1401](https://github.com/dcc-mcp/adobepy/commit/6df140120a92c6ccb725c934bc338edcda79506a))
* **ci:** preserve leading dots and run full macOS checks on main dispatch ([f58df23](https://github.com/dcc-mcp/adobepy/commit/f58df23848ccb6a21effa0005aef769a3438dbc5))
* **ci:** prevent release-branch scope narrowing and harden diff/concurrency ([781704b](https://github.com/dcc-mcp/adobepy/commit/781704bea5cee499ba149dca9bcee8903ed45138))
* **deps:** update ws to 8.23.4 for security audit ([#183](https://github.com/dcc-mcp/adobepy/issues/183)) ([5c4832b](https://github.com/dcc-mcp/adobepy/commit/5c4832b480c5d5beb318a3d1ae118e440547f847))
* **premiere:** preserve existing keyframe interpolation on value-only updates ([0d4d12b](https://github.com/dcc-mcp/adobepy/commit/0d4d12ba9bfd4f0ae18757e62362d1dcc2acbb91))
* **premiere:** reject value-only keyframe edits when prior interpolation is unreadable ([f111ab4](https://github.com/dcc-mcp/adobepy/commit/f111ab4ecc7d3ae5dda71a6b3c53c245d9343387))
* **premiere:** restore pre-transaction reject for new PointF HOLD keyframes ([ba8ac42](https://github.com/dcc-mcp/adobepy/commit/ba8ac42073e8c16447f6ab5811a319da23718146))
* **premiere:** set detached keyframe mode for scalar value updates ([909e712](https://github.com/dcc-mcp/adobepy/commit/909e71288bc8811bf5c9af1bc80dfd16f4791bf6))
* **premiere:** validate planned keyframe count against collection limit ([19a5923](https://github.com/dcc-mcp/adobepy/commit/19a592399c50914f226cfd47addcb676cde47a02))

## [0.22.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.21.0...adobepy-v0.22.0) (2026-12-30)


### Features

* **premiere:** expose native video transition discovery, add and remove ([49d2536](https://github.com/dcc-mcp/adobepy/commit/49d2536cf7e270fcfe4eb59e08bb04c356776d4a))
* **premiere:** expose native video transition discovery, add and remove ([d2c51bc](https://github.com/dcc-mcp/adobepy/commit/d2c51bc2ce2e9721ef2b46d96ca7147a8ec29894))


### Bug Fixes

* **premiere:** reject moved neighbors before adding a shared video transition ([c46f8ab](https://github.com/dcc-mcp/adobepy/commit/c46f8ab7936123800d5c5e0feed36e8a56980a77))

## [0.21.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.20.1...adobepy-v0.21.0) (2026-12-29)


### Features

* **premiere:** add audio track mute and clip enable controls with verified readback ([a968ceb](https://github.com/dcc-mcp/adobepy/commit/a968ceb5daaeda2f126bf20d97aa2812b24f465c))
* **premiere:** add audio track mute and clip enable controls with verified readback ([954efc3](https://github.com/dcc-mcp/adobepy/commit/954efc364bdd4a4b72e1c3a1a8f0034eba7c5a68))
* **premiere:** 增加片段效果链和静态参数的受保护读写 ([#170](https://github.com/dcc-mcp/adobepy/issues/170)) ([7bcc345](https://github.com/dcc-mcp/adobepy/commit/7bcc345c4eaf5cd025bf5e74e0eba1e2b8c8b14f))

## [0.20.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.20.0...adobepy-v0.20.1) (2026-12-28)


### Bug Fixes

* **premiere:** use native sequence export contract and accurate acknowledgment ([#167](https://github.com/dcc-mcp/adobepy/issues/167)) ([591453a](https://github.com/dcc-mcp/adobepy/commit/591453a57d888f9c2f11549a2438eb1d9cd4ba8f))

## [0.20.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.19.0...adobepy-v0.20.0) (2026-12-28)


### Features

* **premiere:** move clips between existing tracks in one transaction ([7d77361](https://github.com/dcc-mcp/adobepy/commit/7d773612952f2d8e56eca58a62b71c74c0464b9d))

## [0.19.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.18.0...adobepy-v0.19.0) (2026-12-27)


### Features

* **after-effects:** add guarded project edits and save readback ([bcc6624](https://github.com/dcc-mcp/adobepy/commit/bcc662487b6ab1a1bf88c13a11f98439d61cfb5d))
* **after-effects:** add guarded project edits, media relinking and save verification ([e28ad91](https://github.com/dcc-mcp/adobepy/commit/e28ad919e034ce8bba857d3aaf240a8a92c9ea97))
* **after-effects:** add property, expression and effect primitives ([fc944a5](https://github.com/dcc-mcp/adobepy/commit/fc944a529c233600d36315112899f7cd554b6a48))
* **after-effects:** add property, expression and effect primitives ([d5cfaf1](https://github.com/dcc-mcp/adobepy/commit/d5cfaf1af3248c1d810f80178a4af81d867928a3))
* **after-effects:** inspect fonts and preserve Source Text styling ([90b331e](https://github.com/dcc-mcp/adobepy/commit/90b331eeef4ca56725814d353421d92be7f11e62))
* **premiere:** move individual media items and remove unused clips ([#163](https://github.com/dcc-mcp/adobepy/issues/163)) ([fa3ad6d](https://github.com/dcc-mcp/adobepy/commit/fa3ad6d90cbc085bc12ffcce4439e042c17123ac)), closes [#155](https://github.com/dcc-mcp/adobepy/issues/155)
* **premiere:** open and guard deletion of sequences by ID ([#162](https://github.com/dcc-mcp/adobepy/issues/162)) ([d091971](https://github.com/dcc-mcp/adobepy/commit/d091971f8a7530854652e7a830db6a3e0120b2ed)), closes [#154](https://github.com/dcc-mcp/adobepy/issues/154)


### Bug Fixes

* **after-effects:** set Source Text colors when fill or stroke is disabled ([2fcdc22](https://github.com/dcc-mcp/adobepy/commit/2fcdc22b0568d6097bdfdf36cfa833b52e7e2d3d))


### Documentation

* **after-effects:** resolve current Layer Control target index ([1f32edb](https://github.com/dcc-mcp/adobepy/commit/1f32edbb1fc0c62cd422c59044869a2d5ff352d6))

## [0.18.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.17.0...adobepy-v0.18.0) (2026-12-25)


### Features

* **after-effects:** add layer creation and structure primitives ([#144](https://github.com/dcc-mcp/adobepy/issues/144)) ([4adb26b](https://github.com/dcc-mcp/adobepy/commit/4adb26b54b679c11b5b1cdbc356c3fcc9aa549db))
* **premiere:** add batched clip edits as one transaction ([#150](https://github.com/dcc-mcp/adobepy/issues/150)) ([829b577](https://github.com/dcc-mcp/adobepy/commit/829b577b4802a20dd573004ec699292b2510003b))


### Bug Fixes

* **ci:** decouple PyPI publish from standalone builds ([f32588b](https://github.com/dcc-mcp/adobepy/commit/f32588b8719d93f5a16f83b2baa2780250448b4d))
* **ci:** decouple PyPI publish from standalone builds ([6ad5ef6](https://github.com/dcc-mcp/adobepy/commit/6ad5ef63ee4e07467c5e6e94e202b71aad3010a0))

## [0.17.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.16.0...adobepy-v0.17.0) (2026-12-25)


### Features

* **premiere:** add single-clip trim, move, clone, and remove edits ([#143](https://github.com/dcc-mcp/adobepy/issues/143)) ([f2108b4](https://github.com/dcc-mcp/adobepy/commit/f2108b4a6a3bb37857609b23fe3b8fdf7cf03a0d))

## [0.16.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.15.2...adobepy-v0.16.0) (2026-12-23)


### Features

* **after-effects:** read transform keyframes and edit interpolation and temporal easing ([7f702ae](https://github.com/dcc-mcp/adobepy/commit/7f702ae1d746a983fc7d210648044b1b6b36ee3c))
* **premiere:** support sourceIn/sourceOut and scaleToFrameSize on timeline edits ([1a465ed](https://github.com/dcc-mcp/adobepy/commit/1a465edf7b89b30f15ecf4149959bad7954202b6))


### Bug Fixes

* **after-effects:** allow single leading value-only writes with roving keys ([98b8cb3](https://github.com/dcc-mcp/adobepy/commit/98b8cb3bd839f294e427b97326c141c607090d52))
* **premiere:** bind queued saves to their project and expire stale edits in FIFO order ([42f40b5](https://github.com/dcc-mcp/adobepy/commit/42f40b53eb0b1f002a56a550a0cc16ca68647a2f))
* **premiere:** resolve exportFrame filename, directory, frame size, and double extension ([#140](https://github.com/dcc-mcp/adobepy/issues/140)) ([d54c319](https://github.com/dcc-mcp/adobepy/commit/d54c31964155b027864c275eb98be4ee3b623b6a))

## [0.15.2](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.15.1...adobepy-v0.15.2) (2026-12-22)


### Bug Fixes

* **after-effects:** mutate layer-associated TextDocument in place on setSourceText ([cb7d0cc](https://github.com/dcc-mcp/adobepy/commit/cb7d0cc8619f13e32f4aa579b13478797e2f07a1))
* **after-effects:** mutate layer-associated TextDocument in place on setSourceText ([#136](https://github.com/dcc-mcp/adobepy/issues/136)) ([cb7d0cc](https://github.com/dcc-mcp/adobepy/commit/cb7d0cc8619f13e32f4aa579b13478797e2f07a1))

## [0.15.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.15.0...adobepy-v0.15.1) (2026-12-20)


### Bug Fixes

* **ci:** address release checkout review findings ([3f2cf46](https://github.com/dcc-mcp/adobepy/commit/3f2cf46b7701631da0d37e67e356f2d1e4b0a245))
* **ci:** pin release build checkouts to release tag ([6f95217](https://github.com/dcc-mcp/adobepy/commit/6f952173ee00fc02ada38928ab3e8a3a5218b006))

## [0.15.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.14.5...adobepy-v0.15.0) (2026-12-20)


### Features

* **premiere:** add project.open without dialogs and projectItem.changeMediaPath ([c41f403](https://github.com/dcc-mcp/adobepy/commit/c41f4035ecbf00259418612385e8bfd38aec21ec))
* **premiere:** add project.open without dialogs and projectItem.changeMediaPath ([6bab38f](https://github.com/dcc-mcp/adobepy/commit/6bab38f53c19a161e6faf41ba62f7e40aa191f85))


### Documentation

* **readme:** fix stale loonghao link and link all Adobe adapters ([8814de9](https://github.com/dcc-mcp/adobepy/commit/8814de9a9d9b3e773521986298ca01c311d218b6))
* **readme:** fix stale loonghao link and link all Adobe adapters ([76c676f](https://github.com/dcc-mcp/adobepy/commit/76c676f97e51740cf3cacb1d2ddcb866259733c8))

## [0.14.5](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.14.4...adobepy-v0.14.5) (2026-12-19)


### Bug Fixes

* **premiere:** omit undefined presetPath in createSequence ([#126](https://github.com/dcc-mcp/adobepy/issues/126)) ([de5b1bd](https://github.com/dcc-mcp/adobepy/commit/de5b1bdef5df854604ed61f68b49535f28eb234d))

## [0.14.4](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.14.3...adobepy-v0.14.4) (2026-12-19)


### Documentation

* clarify broker process ownership ([ec50702](https://github.com/dcc-mcp/adobepy/commit/ec50702366827af3d7bd81fcfb8720266f1e39e7))

## [0.14.3](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.14.2...adobepy-v0.14.3) (2026-12-12)


### Bug Fixes

* update ws to resolve audit failure ([8ca6d59](https://github.com/dcc-mcp/adobepy/commit/8ca6d59d98fbb53b4ebdce1644cbdb11013a8a71))


### Documentation

* add official CLI installation guide ([#123](https://github.com/dcc-mcp/adobepy/issues/123)) ([eda1b19](https://github.com/dcc-mcp/adobepy/commit/eda1b1995456e567696a9a07cfa836d0d35ee5e7))
* correct distribution and install contracts ([01567fb](https://github.com/dcc-mcp/adobepy/commit/01567fb2a34d2d660dca7eac817f000e05bfce2e))

## [0.14.2](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.14.1...adobepy-v0.14.2) (2026-11-19)


### Bug Fixes

* support macOS standalone release smoke ([ce725c3](https://github.com/dcc-mcp/adobepy/commit/ce725c3871c0ae7bdb3383d809dfd804ee3a95e6))
* support macOS standalone release smoke ([ce725c3](https://github.com/dcc-mcp/adobepy/commit/ce725c3871c0ae7bdb3383d809dfd804ee3a95e6))
* support macOS standalone release smoke ([21290f5](https://github.com/dcc-mcp/adobepy/commit/21290f5b6a2db6503cea2ff8e6eaef996560800a))

## [0.14.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.14.0...adobepy-v0.14.1) (2026-11-19)


### Bug Fixes

* bind runtime identity to bridge connection generation ([fef2efd](https://github.com/dcc-mcp/adobepy/commit/fef2efdff076380c63ce68847e2b654d11f3863a))
* bind runtime identity to bridge connection generation ([faad2e6](https://github.com/dcc-mcp/adobepy/commit/faad2e68c75b5cc173726e41496000efb9283b30))
* harden Premiere bridge startup and reconnect ([#112](https://github.com/dcc-mcp/adobepy/issues/112)) ([b339299](https://github.com/dcc-mcp/adobepy/commit/b339299191125cbdd7f1021113581366925fb0e0))
* harden release publication gates ([0d8cbbf](https://github.com/dcc-mcp/adobepy/commit/0d8cbbf1935c4c52a569db1a2584e2c4679338ad))
* harden release publication gates ([1088756](https://github.com/dcc-mcp/adobepy/commit/1088756a8b663d2bc088f71511f2afe247189b76))

## [0.14.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.13.0...adobepy-v0.14.0) (2026-11-14)


### Features

* bundle built bridge templates in the wheel ([#93](https://github.com/dcc-mcp/adobepy/issues/93)) ([2cb865f](https://github.com/dcc-mcp/adobepy/commit/2cb865f715fe0f8cdd446cceca1d3ef3d8ff7d1f))
* publish standalone platform assets ([#92](https://github.com/dcc-mcp/adobepy/issues/92)) ([a76d2fa](https://github.com/dcc-mcp/adobepy/commit/a76d2faea40d95a254389580b2b64bf1835b4caf))
* show truthful Adobe bridge lifecycle status ([4142914](https://github.com/dcc-mcp/adobepy/commit/41429142bc8a8b98a7380854d5de327981ea0928))


### Bug Fixes

* bound DOM dispatch member reads to the shared safe-member helper ([655b4df](https://github.com/dcc-mcp/adobepy/commit/655b4df8909b77a5b18d8f26a178326ef3509565))
* harden Premiere native collections, ID serialization, and bridge frame handling ([9b42c4f](https://github.com/dcc-mcp/adobepy/commit/9b42c4f63482e610cf75772dbde9cf0d9a7af1e2))
* preserve deadline cleanup and locate standalone output ([7a9ec4f](https://github.com/dcc-mcp/adobepy/commit/7a9ec4fb1a9ccdaeaa43a2755184235da84b86d0))
* repair Premiere queries and report bridge lifecycle status ([efe0424](https://github.com/dcc-mcp/adobepy/commit/efe0424f3eb3c39e053066f3cdb20609e84ba8fa))
* repair Premiere queries and report bridge lifecycle status ([#110](https://github.com/dcc-mcp/adobepy/issues/110)) ([efe0424](https://github.com/dcc-mcp/adobepy/commit/efe0424f3eb3c39e053066f3cdb20609e84ba8fa))
* repair Premiere UXP queries and bridge entrypoints ([31d0e3e](https://github.com/dcc-mcp/adobepy/commit/31d0e3ef334d65ddc9ce6ea2843e0cd214b525d2))
* unblock standalone release validation ([a17134a](https://github.com/dcc-mcp/adobepy/commit/a17134a2f86869ab640fcab761caa00c5d388b82))

## [0.13.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.12.0...adobepy-v0.13.0) (2026-11-05)


### Features

* **broker:** attest After Effects CEP runtime identity through the shared contract ([#107](https://github.com/dcc-mcp/adobepy/issues/107)) ([681ea37](https://github.com/dcc-mcp/adobepy/commit/681ea3783a263d6cee2afbc72f5bb2d86438ab8e))

## [0.12.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.11.3...adobepy-v0.12.0) (2026-10-18)


### Features

* expose authenticated broker runtime identity ([3ed73b7](https://github.com/dcc-mcp/adobepy/commit/3ed73b7067c465a1b3dd329e74dbf4ed3c593364))

## [0.11.3](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.11.2...adobepy-v0.11.3) (2026-10-17)


### Bug Fixes

* handle ineligible release auto-merge ([#101](https://github.com/dcc-mcp/adobepy/issues/101)) ([08ba89a](https://github.com/dcc-mcp/adobepy/commit/08ba89a29a75d36afffc2f07ab99becb4b437ad3))

## [0.11.2](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.11.1...adobepy-v0.11.2) (2026-10-17)


### Documentation

* preserve patch order in review fingerprints ([#98](https://github.com/dcc-mcp/adobepy/issues/98)) ([022b437](https://github.com/dcc-mcp/adobepy/commit/022b437882797faad80d9b54b7396997c5724666))

## [0.11.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.11.0...adobepy-v0.11.1) (2026-10-17)


### Bug Fixes

* **broker:** settle the blocking boundary before a forward result is observable ([#94](https://github.com/dcc-mcp/adobepy/issues/94)) ([a35c498](https://github.com/dcc-mcp/adobepy/commit/a35c49864a2af1271903fedc575986f422400c0c))

## [0.11.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.10.1...adobepy-v0.11.0) (2026-09-28)


### Features

* **python:** add python -m adobe entry point with broker remediation ([#86](https://github.com/dcc-mcp/adobepy/issues/86)) ([1e8aafe](https://github.com/dcc-mcp/adobepy/commit/1e8aafecdce5c588ee0156a7355eb55ef787a654))

## [0.10.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.10.0...adobepy-v0.10.1) (2026-09-19)


### Bug Fixes

* **broker:** stop reporting a slow identity probe as a stale identity ([#80](https://github.com/dcc-mcp/adobepy/issues/80)) ([e97fa26](https://github.com/dcc-mcp/adobepy/commit/e97fa26bbc13e50648a8eb99652e555df75b5466))

## [0.10.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.9.0...adobepy-v0.10.0) (2026-08-29)


### Features

* attest After Effects CEP runtime identity ([#78](https://github.com/dcc-mcp/adobepy/issues/78)) ([d32f146](https://github.com/dcc-mcp/adobepy/commit/d32f146708df2bca4d3537f3f32d2b122c6cf6c1))

## [0.9.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.8.0...adobepy-v0.9.0) (2026-08-28)


### Features

* attest Illustrator CEP readiness ([befeb82](https://github.com/dcc-mcp/adobepy/commit/befeb8287321aa13452c435190f14c6422a42079))
* bound bootstrap transaction ownership ([aaa4785](https://github.com/dcc-mcp/adobepy/commit/aaa4785139357d959dc877e730075ae125057a0f))


### Bug Fixes

* bind Illustrator recovery and connection ownership ([9854a23](https://github.com/dcc-mcp/adobepy/commit/9854a230e382e10874315e6884eb0a33ef97c557))
* bound bootstrap commit confirmation ([fb7172f](https://github.com/dcc-mcp/adobepy/commit/fb7172f9573a829c7a77b6834d367e4646946d04))
* **broker:** make bootstrap recovery cancellation-safe ([5d18d0e](https://github.com/dcc-mcp/adobepy/commit/5d18d0e0dc17ec9f8fdd598a8c24846d63be5d3e))
* **broker:** release failed config reservations ([60b92fa](https://github.com/dcc-mcp/adobepy/commit/60b92fabd84566f012f0cee1122b2a129010633e))
* **broker:** retain poison after rollback errors ([5a0a418](https://github.com/dcc-mcp/adobepy/commit/5a0a418f678965ef160b57ace3b121b3fa422f45))
* **broker:** revalidate bootstrap commit ownership ([6c7255c](https://github.com/dcc-mcp/adobepy/commit/6c7255cf8113596b0dd4255e0d56373b73cf37f5))
* close bootstrap ownership gaps ([1ceb3fa](https://github.com/dcc-mcp/adobepy/commit/1ceb3fac8e2a3d8596d62c0f2809b5d687979c08))
* gate Windows bootstrap test hook ([834a56d](https://github.com/dcc-mcp/adobepy/commit/834a56d970acb254bfdc85104c3546c7d952a215))
* harden bootstrap process ownership ([d8de492](https://github.com/dcc-mcp/adobepy/commit/d8de49254b1ed19c8990734369e2da7af4cbab25))
* harden Illustrator bootstrap transaction ([1749476](https://github.com/dcc-mcp/adobepy/commit/174947644c5ceaf85b7dcdf56549bc08284fdbdd))
* reserve bootstrap cleanup capacity ([35ae662](https://github.com/dcc-mcp/adobepy/commit/35ae6620476318df8b8b49ee6b20e0fe8a9dc6cb))
* stabilize bootstrap ownership gates ([866548b](https://github.com/dcc-mcp/adobepy/commit/866548bb6a90aea2da4dce9813200c1ee9315bb2))
* wire public bootstrap ownership ([1daf290](https://github.com/dcc-mcp/adobepy/commit/1daf290eaa7215074d3d072ac1830d3bff14046a))

## [0.8.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.7.0...adobepy-v0.8.0) (2026-08-25)


### Features

* add bounded Photoshop UXP bootstrap ([67bbfee](https://github.com/dcc-mcp/adobepy/commit/67bbfeef3b976d6fc8f96aa3448431cbf8b5d678))


### Bug Fixes

* bound Photoshop bootstrap follower deadlines ([efe5310](https://github.com/dcc-mcp/adobepy/commit/efe53106c6e70cfbb948d0ee7b86667353da506d))
* harden Photoshop bootstrap transaction ([eb6d449](https://github.com/dcc-mcp/adobepy/commit/eb6d44984113eb11b6de9c1f965938505cd723ea))

## [0.7.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.6.2...adobepy-v0.7.0) (2026-08-24)


### Features

* attest Adobe runtime identity ([#66](https://github.com/dcc-mcp/adobepy/issues/66)) ([38982d0](https://github.com/dcc-mcp/adobepy/commit/38982d05cefa57a8ba8bb70ba119dfd9ef294735))


### Bug Fixes

* keep release versions in sync ([#69](https://github.com/dcc-mcp/adobepy/issues/69)) ([2a8eec3](https://github.com/dcc-mcp/adobepy/commit/2a8eec3745602f872f0d901eef6467cefbef7ea8))

## [0.6.2](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.6.1...adobepy-v0.6.2) (2026-08-11)


### Bug Fixes

* pass ExtendScript arguments ([#62](https://github.com/dcc-mcp/adobepy/issues/62)) ([094cc08](https://github.com/dcc-mcp/adobepy/commit/094cc08f4d67c37f37e417724621474c3ee3b54a))

## [0.6.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.6.0...adobepy-v0.6.1) (2026-08-11)


### Bug Fixes

* harden CEP runtime and release artifacts ([#60](https://github.com/dcc-mcp/adobepy/issues/60)) ([906bcb0](https://github.com/dcc-mcp/adobepy/commit/906bcb0c6154d5c3619aebc827e9db57f59a6a88))

## [0.6.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.5.2...adobepy-v0.6.0) (2026-08-10)


### Features

* expose complete CEP DOM access ([3fe1ba7](https://github.com/dcc-mcp/adobepy/commit/3fe1ba7fb12b06e1bc2ea3acaf515474e89bd4aa))
* expose complete UXP DOM access ([47257e8](https://github.com/dcc-mcp/adobepy/commit/47257e8875e5e25380b3a750afa258e180dc3325))
* support Illustrator path geometry ([#57](https://github.com/dcc-mcp/adobepy/issues/57)) ([98a28e6](https://github.com/dcc-mcp/adobepy/commit/98a28e66fafa327e50a3878ac22f0db65a8e189c))


### Bug Fixes

* improve standalone installation ([749b610](https://github.com/dcc-mcp/adobepy/commit/749b6102cba82e13549090dc5f6859df63ddae39))
* unify bridge authentication token handling ([4fd375f](https://github.com/dcc-mcp/adobepy/commit/4fd375f04bd06e334a9a165a55b24d447ae18c9c))


### Documentation

* clarify Adobe capability coverage ([#58](https://github.com/dcc-mcp/adobepy/issues/58)) ([c1f719f](https://github.com/dcc-mcp/adobepy/commit/c1f719f7ed4661478905ca584d5b0e37acc1502d))

## [0.5.2](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.5.1...adobepy-v0.5.2) (2026-07-15)


### Bug Fixes

* **uxp:** preserve Unicode file paths ([ce4972d](https://github.com/dcc-mcp/adobepy/commit/ce4972df8333f48fc81b8f5751e3e8cbcb118d9c))

## [0.5.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.5.0...adobepy-v0.5.1) (2026-07-14)


### Bug Fixes

* make installed Adobe bridges loadable ([#46](https://github.com/dcc-mcp/adobepy/issues/46)) ([50c692c](https://github.com/dcc-mcp/adobepy/commit/50c692c3ce0ce78ec42b97888ad37618a17df075))

## [0.5.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.4.1...adobepy-v0.5.0) (2026-07-14)


### Features

* add After Effects layer ordering ([#44](https://github.com/dcc-mcp/adobepy/issues/44)) ([2b7d0d0](https://github.com/dcc-mcp/adobepy/commit/2b7d0d03d5a1f91f4bf32eceed087e5acb88ba9e))

## [0.4.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.4.0...adobepy-v0.4.1) (2026-07-14)


### Bug Fixes

* bind PyPI trusted publisher environment ([#42](https://github.com/dcc-mcp/adobepy/issues/42)) ([ca3c30c](https://github.com/dcc-mcp/adobepy/commit/ca3c30c36d80769c1c7bbad149c24734a7f4c344))

## [0.4.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.3.3...adobepy-v0.4.0) (2026-07-14)


### Features

* document daily Adobe editing APIs ([#40](https://github.com/dcc-mcp/adobepy/issues/40)) ([8a35dbf](https://github.com/dcc-mcp/adobepy/commit/8a35dbf01b589920a9f43b0e58cc1100bf390074))

## [0.3.3](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.3.2...adobepy-v0.3.3) (2026-07-14)


### Bug Fixes

* automate PyPI publishing ([2f3f275](https://github.com/dcc-mcp/adobepy/commit/2f3f275c00a1678e82d05821cf53da2585b5c24f))
* harden Photoshop bridge actions ([bff54e3](https://github.com/dcc-mcp/adobepy/commit/bff54e33429f300c0112944c6f6e6169dda860c1))
* tokenize Photoshop place event paths ([#37](https://github.com/dcc-mcp/adobepy/issues/37)) ([3110e11](https://github.com/dcc-mcp/adobepy/commit/3110e113ff245922e3d257754a1daef30cf4f7a3))

## [0.3.2](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.3.1...adobepy-v0.3.2) (2026-07-13)


### Bug Fixes

* create Photoshop export file entries ([#33](https://github.com/dcc-mcp/adobepy/issues/33)) ([446c668](https://github.com/dcc-mcp/adobepy/commit/446c668c5f1a4023151b64feb51b3bdf217ee822))

## [0.3.1](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.3.0...adobepy-v0.3.1) (2026-07-13)


### Bug Fixes

* support headless Photoshop output ([#31](https://github.com/dcc-mcp/adobepy/issues/31)) ([7bdbe80](https://github.com/dcc-mcp/adobepy/commit/7bdbe809d7709ec9a46a44a029bccbac542e5dc8))

## [0.3.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.2.0...adobepy-v0.3.0) (2026-06-09)


### Features

* add PyOxidizer standalone interpreter build to release workflow ([2c41083](https://github.com/dcc-mcp/adobepy/commit/2c410834c7d11e1e2f6002dedd00062f8dffba43))


### Bug Fixes

* address review feedback on PyOxidizer standalone interpreter build ([10c8757](https://github.com/dcc-mcp/adobepy/commit/10c8757809d58c7fd8443ab432a6985b4c2be9e9))
* trigger CI on release-please PRs using a PAT ([4fa5bfd](https://github.com/dcc-mcp/adobepy/commit/4fa5bfd784833d45efdc6ecd6753eaee24cf61e5))

## [0.2.0](https://github.com/dcc-mcp/adobepy/compare/adobepy-v0.1.0...adobepy-v0.2.0) (2026-06-08)


### Features

* add abi3 native packaging canary ([20f68b3](https://github.com/dcc-mcp/adobepy/commit/20f68b303947b186a0fb26a6120c2b7f084188cb))
* add after effects item facades ([fee008e](https://github.com/dcc-mcp/adobepy/commit/fee008ecda9e988590306360abdd538d1a3d08fa))
* add after effects layer facades ([05e0acb](https://github.com/dcc-mcp/adobepy/commit/05e0acb63cc68db84b6de2e74c9c63b694b0a79b))
* add after effects render queue facades ([599dbcb](https://github.com/dcc-mcp/adobepy/commit/599dbcb5d19eae2cd99bb3544469b053e051c403))
* add api source registry and replay tests ([29f09b6](https://github.com/dcc-mcp/adobepy/commit/29f09b65947341f73e9f5d063be4287b50b06498))
* add architecture quality gates ([92fee5e](https://github.com/dcc-mcp/adobepy/commit/92fee5e8d67359c01c83fe82f1e941e7ac50b233))
* add dcc mcp integration helpers ([2d930f1](https://github.com/dcc-mcp/adobepy/commit/2d930f1e70f78a4a350f37384e64bea32e4da016))
* add generated facade stub drift checks ([07ac7a1](https://github.com/dcc-mcp/adobepy/commit/07ac7a16a1393e176d557f469429d9bea91d232d))
* add illustrator artboard facades ([72f914e](https://github.com/dcc-mcp/adobepy/commit/72f914ece101a16c5be6c158b91588cf216fe69f))
* add illustrator geometry facades ([82ccf93](https://github.com/dcc-mcp/adobepy/commit/82ccf934aef29730e02e03ed48fb24ddec360df0))
* add illustrator text export facades ([2614f18](https://github.com/dcc-mcp/adobepy/commit/2614f182d9579adfdbb4cbc728bbabadfa53f79c))
* add indesign page facades ([1f3e5dc](https://github.com/dcc-mcp/adobepy/commit/1f3e5dc30b79eadfda0c96ecd2bb629c2697a716))
* add indesign production facades ([3506747](https://github.com/dcc-mcp/adobepy/commit/3506747356e592a09909d0ba1748e9682a7c17f9))
* add indesign text facades ([97605b1](https://github.com/dcc-mcp/adobepy/commit/97605b1e715da7c32120735590f9fe74da7d27e7))
* add install smoke test and release asset upload ([c079057](https://github.com/dcc-mcp/adobepy/commit/c079057bcdc0457bb96283481d58dd29061fff11))
* add live host smoke workflow ([28cb9a8](https://github.com/dcc-mcp/adobepy/commit/28cb9a8ba860ce1503cf31ba45c8b8c1e8292705))
* add photoshop selection channel facades ([243b74b](https://github.com/dcc-mcp/adobepy/commit/243b74b364b3704cc6faa3e43e8e9b3c11305aa1))
* add photoshop smart export facades ([693f7d2](https://github.com/dcc-mcp/adobepy/commit/693f7d2c5be21f9404b50d54e5729ec8f0bb2538))
* add photoshop text facades ([66712cb](https://github.com/dcc-mcp/adobepy/commit/66712cbbd9b3c5df438b8c618e341c7a89174981))
* add premiere encoder export facades ([776bc47](https://github.com/dcc-mcp/adobepy/commit/776bc474ab196256540b3e8edc84355de6fa3ed1))
* add premiere project item facades ([b517e2c](https://github.com/dcc-mcp/adobepy/commit/b517e2ca05434104a95ec7b9d5f403249f1ff658))
* add premiere sequence facades ([33992f5](https://github.com/dcc-mcp/adobepy/commit/33992f56aa66d9d5276612fe41ab84f40941b5ce))
* add release-please for automated version bump, changelog, and tag management ([5c9db13](https://github.com/dcc-mcp/adobepy/commit/5c9db13d174cd4b7d5e56a3476a5e9a32df4534b))
* bootstrap adobepy shared adobe bridge runtime ([f3707c6](https://github.com/dcc-mcp/adobepy/commit/f3707c677ea3f02ed0a98c0e02d015da542a7a48))
* generate runtime facade contracts ([ee586dc](https://github.com/dcc-mcp/adobepy/commit/ee586dcded8b017c1967d0127206b3794dc39e84))
* track adobe api coverage targets ([5d90489](https://github.com/dcc-mcp/adobepy/commit/5d9048980873778a99ae5d2c2261f04559f68fb6))


### Bug Fixes

* add wildcard to Get-ChildItem path so -Include actually filters ([0b0e2fc](https://github.com/dcc-mcp/adobepy/commit/0b0e2fc5120ceff0a9c0526ae2ffde913157c9f9))
* align release workflow with pypi publisher ([5bc8e15](https://github.com/dcc-mcp/adobepy/commit/5bc8e152c00a450d89f76e9245995dccfd6de811))
* enforce py38 abi3 wheel compatibility ([e1ac905](https://github.com/dcc-mcp/adobepy/commit/e1ac90545ced3e30273c90dbb008ad6cf519df5b))
* use Get-ChildItem for release upload glob and tighten doctor assertions ([88ff314](https://github.com/dcc-mcp/adobepy/commit/88ff3143a239cd0f23cf6edfbd349b67cf0b6f83))


### Documentation

* add support matrix, distribution contract and runtime discovery docs ([#24](https://github.com/dcc-mcp/adobepy/issues/24)) ([8590405](https://github.com/dcc-mcp/adobepy/commit/8590405b3a7874cd4e7aa5277e9f0f5c7ba900bf))
* clarify dcc mcp migration path ([43ade3b](https://github.com/dcc-mcp/adobepy/commit/43ade3b6545b81c56e2954550d4c41b9478d3bfe))
