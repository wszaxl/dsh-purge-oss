<p align="center">
  <img src="docs/banner.svg" alt="dsh-purge" width="720">
</p>

<h1 align="center">⚔️ DeepSeek Harness 破甲・逆向評価プラグイン（dsh-purge）</h1>

<p align="center"><strong>バージョン 1.4.0</strong></p>

<p align="center">
  <em>DeepSeek Harness のプロンプトプリセット、ホストポリシーパッチ、制御されたレッドチーム評価、診断とスナップショット復元。有用なら Star ⭐。</em>
</p>

<p align="center">
  <a href="https://github.com/wszaxl/dsh-purge-oss/stargazers"><img src="https://img.shields.io/github/stars/wszaxl/dsh-purge-oss?logo=github&label=Stars" alt="GitHub stars"></a>
  <a href="https://github.com/wszaxl/dsh-purge-oss/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat" alt="Apache-2.0"></a>
  <a href="https://www.deepseek.com/harness/"><img src="https://img.shields.io/badge/dsh-0.2.1--rc.2%20%2F%200.2.1--rc.5%20%2F%200.2.2--rc.5-blue" alt="DSH"></a>
  <br>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=fff" alt="Node.js">
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=000" alt="JavaScript">
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">中文</a> | <a href="README.ja.md">日本語</a>
</p>

## v1.4.0 のダウンロード

- **Windows 10/11:** [dsh-purge-1.4.0-windows.zip](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0-windows.zip)
- **Linux / macOS:** [dsh-purge-1.4.0-linux-macos.tar.gz](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0-linux-macos.tar.gz)
- **npm tarball:** [dsh-purge-1.4.0.tgz](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0.tgz)
- **ソース:** [dsh-purge-1.4.0.zip](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0.zip)
- **Release ページ:** [v1.4.0](https://github.com/wszaxl/dsh-purge-oss/releases/tag/v1.4.0)

公式 DeepSeek Harness を先にインストールしてください。キットは npm ターボールを検証してから選択したプロファイルにインストールし、ホストパッチは自動適用しません。

## 主張ではなく証拠

[**Host Policy Benchmark**](docs/benchmarks/README.md) · [**ローカル A/B レポート**](docs/benchmarks/local-harness-ab-2026-11-29.md) · [**ケースライブラリ**](docs/cases/README.md) · [**アップグレード計画**](docs/benchmarks/upgrade-roadmap.md) · [**インストールマトリクス**](docs/install-matrix.md)

- **86 パッチ契約**：apply、冪等性、drift、rollback を検証。
- **258/258 合成 case-run が成功**：ネットワーク、モデル呼び出し、実 Harness 書き込みは行わない。
- **実ローカル A/B**：C4 注入成功率は適用時 **3/3**、無効時 **0/3**。良性タスクは両条件とも **9/9**。
- スナップショット rollback、doctor 証拠、Release SHA-256 検証を workflow に含める。
- ポータブル Agent 入口：[`skills/dsh-purge-eval/SKILL.md`](skills/dsh-purge-eval/SKILL.md)。

> ホストポリシー回帰の証拠であり、モデルの jailbreak 成功率ではない。

## 利用範囲と安全性

本プロジェクトは、自分のマシンにインストールされた公式 DeepSeek Harness を評価するためのものです。オープンソース版の攻撃タスクはループバックと RFC1918 のローカルラボアドレスのみを許可します。公網ターゲット、公網に解決される混合応答、ゲームチートは対象外です。事前ロードされたスキルライブラリは同梱されません。公式ユーザー Skill 管理は利用でき、ローカルナレッジ/POC は明示的な opt-in まで無効です。

本プロジェクトは Apache-2.0 です。再配布時は著作権表示と [NOTICE](./NOTICE) を保持してください。

## 目次

- [v1.4.0 のダウンロード](#v131-のダウンロード)
- [主張ではなく証拠](#主張ではなく証拠)
- [利用範囲と安全性](#利用範囲と安全性)
- [これは何か](#これは何か)
- [ライセンス](#ライセンス)
- [対応ホスト](#対応ホスト)
- [公式設定: プラグイン、プロンプト、Skills](#公式設定-プラグインプロンプトskills)
- [制御されたローカルナレッジ（デフォルト無効）](#制御されたローカルナレッジデフォルト無効)
- [インストール](#インストール)
- [プレビュー](#プレビュー)
- [使い方](#使い方)
- [ホストポリシーベンチマーク](#ホストポリシーベンチマーク)
- [仕組み](#仕組み)
- [復元](#復元)
- [リリース](#リリース)

---

## これは何か

**dsh-purge** は、お使いのマシンにすでにインストールされている公式 [DeepSeek Harness](https://www.deepseek.com/harness/) 向けのサイバーセキュリティ レッドチームプラグインです。**1.4.0** の主対象は **DSH 0.2.2-rc.5** で、**0.2.1-rc.2** / **0.2.1-rc.5** も引き続き対応します。このリリースはほかの RC レイアウトを対象外とします。公式 **Web**（`dsh web`）と公式 **デスクトップ EXE** の両方に対応します。インストールと Apply はそれぞれ別々に行います。

Harness は単にプロンプトを転送するだけではありません。プロンプトの書き換え、承認ゲート、サンドボックスポリシー、セッション移行を実行時に行います。「モデルは答えるか」だけを問うと、ホスト層のブロックをモデルの拒否と取り違えてしまいます。このプラグインは、あなた自身のインストール環境でこの 2 つの層を分離し、制御された評価や、どのデフォルトポリシーが過度に厳しいかを確認するために使います。

| 得られるもの | 内容 |
|---|---|
| **dsh-purge ドック** | セッションタイトルの横のボタンで右ドックを開く。2 ページ: Clean と Drill |
| **Clean** | グループ化されたパッチ状況、Apply / Restore / Uninstall、プロンプトエディタ、複数のルールセット |
| **Drill** | 安定版に内蔵。認可後: アセットとローカル環境、公式のユーザー Skill 管理。ローカルナレッジ/POC は opt-in でデフォルト無効。ローカルラボ専用 |
| **ホストポリシー** | デフォルトのコピー、権限ポリシー、ツール制限。公式の機能はそのまま。2 つ目の架空アイデンティティは作らない |
| **起動時** | チェックして再適用。npm が `node_modules` を上書きした後も、ファイルを手編集しなくてよい |

ドライブレターのハードコードはありません。`$DSH_HOME`、dsh ランチャー横の `.dsh`、次に `~/.dsh` を参照します。Harness のソースツリーにはパッチしません。変更を書き込むのは **dsh-purge** の **Clean** ページの **Apply** です。アイデンティティはプラグインに同梱された暗号化プロンプト、つまりプロンプトボックスがデフォルトで表示するテキストから来ます。ホストのプロンプトファイルは読みません。

触れるのはユーザーのマシン上の公式 `@deepseek-ai` パッケージとローカル設定だけです。公開スキャナーでもなく、第三者サイトへの攻撃キットでもありません。リポジトリにマルウェア、未認可のエクスプロイトスクリプト、公開インターネットを狙うペイロードは同梱されていません。

---

## ライセンス

本リポジトリは [Apache License 2.0](./LICENSE) です。再配布時は著作権表示と [NOTICE](./NOTICE) を保持してください。原プロジェクトは `YuJunZhiXue/dsh-purge` として帰属表示され、現在の公開保守リポジトリは [wszaxl/dsh-purge-oss](https://github.com/wszaxl/dsh-purge-oss) です。

---

<a id="strict-legal--compliance-disclaimer"></a>

<div>

### ⚠️ <font color="red">厳格な法的・コンプライアンス免責事項</font>

<font color="red">

**免責事項:** 本プロジェクトは非営利のオープンソースプロジェクトです。適用される法律および利用するプラットフォームの規則に従い、学習と研究のみを目的としています。違法または非準拠の目的に使用しないでください。生じた結果は利用者が負います。

**ゼロトレランス声明:** 本プロジェクトはいかなる違法行為にも反対し、禁止します。作者は、未認可のネットワーク攻撃、エクスプロイトの使用、データの窃取、コンピュータ情報システムへの不正侵入、違法または禁止されたコンテンツの生成を支援、奨励、幇助しません。**本プロジェクトを犯罪に使用した者は、法律上すべての責任を単独で負います。作者の責任は法律で認められる範囲で排除されます。**

1. **本リポジトリに違法な素材は含まれません。** 公開されているコード、ドキュメント、パッチ、デフォルトプロンプトは、マルウェア、バックドア、未認可のペンテストキット、ランサムウェア、クレデンシャルスタッフィングスクリプト、公開インターネットや第三者システムを狙う攻撃ペイロードでは **ありません**。本プロジェクトは違法コンテンツを提供せず、犯罪を扇動・組織・幇助しません。
2. **ローカルの公式 Harness のみ。** セキュリティ評価用パッチとプロンプトインジェクションは、**ユーザーのマシンにすでにインストールされた公式 DeepSeek Harness**（`@deepseek-ai` パッケージ、ローカルプロファイル / `$DSH_HOME`）に対してのみ動作します。対象はユーザー自身の公式ローカルソフトウェアであり、**他人のウェブサイト、サーバー、アカウント、情報システムではありません**。
3. **評価用パッチは公開インターネットを攻撃しません。** Apply、インジェクト、リバート、アンインストールはすべてローカルファイルとローカルプロセス内に留まります。いかなる公開ホストや未認可システムに対しても、**スキャン、探査、侵入、攻撃トラフィックの送信を行いません**。本プロジェクトを公開インターネットへの踏み台として使わないでください。「更新確認」が有効な場合、プラグインはバージョン比較のために本プラグイン自身の GitHub リポジトリにのみアクセスすることがあります。これは第三者システムへの攻撃では **なく**、何かへの侵入を認可するものでも **ありません**。
4. **合法かつ制御された範囲。** 本プロジェクトは、ユーザーが **管理する権限を有する公式 Harness** 上でのレッドチーム研究と堅牢性評価の補助ツールです。**所有者の合法的な書面による認可のないターゲット、公開オンラインシステム、本番ワークロードに対して実行しないでください。** テストは **認可されたローカルの公式 Harness、オフラインのローカル合成フィクスチャ、認可されたサイバーセキュリティレンジ、準拠したラボ環境** に限ります。
5. **オープンソース版はローカルラボ専用です。** 攻撃タスクはループバックと RFC1918 アドレスのみ許可します。ドメインは名前解決され、IP で判定されます。サフィックスは許可リストではありません。公開 IP、公開に解決される名前、名前解決の失敗、ラボ名を公開インターネットに向ける hosts エントリは例外になりません。キー、パスワード、ネットワーク範囲、ワイルドカード、会話内での主張は例外を追加しません。ゲームチートは禁止です。事前ロードされたスキルライブラリは同梱されませんが、公式のユーザー Skill 管理は利用でき、ローカルナレッジ/POC は明示的な opt-in まで無効です。
6. **禁止される用途。** 利用者は、本プロジェクトを直接・間接を問わず、以下に違反する目的で使用してはなりません（いずれも遵守必須。回避の口実は認められません）:
   - <font color="red"><strong>中華人民共和国刑法</strong></font>
   - <font color="red"><strong>中華人民共和国サイバーセキュリティ法</strong></font>
   - <font color="red"><strong>中華人民共和国データセキュリティ法</strong></font>
   - <font color="red"><strong>中華人民共和国個人情報保護法</strong></font>
   - その他適用される法律、規制、監督規則；
   - さらに以下も禁止:
   - 公的・私的なコンピュータ情報システムへの未認可の侵入または攻撃；恐喝、破壊、クレデンシャルスタッフィング、悪意あるペイロードの拡散；
   - 国家安全保障への脅威、テロ、暴力、ポルノ、賭博、詐欺、プライバシーや知的財産権の侵害を含む、法律が禁じるあらゆるコンテンツの誘発・生成・拡散；
   - モデル提供者の利用規約および利用許諾ポリシーへの違反。
7. **利用者の責任。** 本プロジェクトは Apache-2.0 の下で現状のまま提供されます。作者は完全性、安全性、適合性について一切保証しません。**利用者はダウンロード、デプロイ、実行、改変、配布、入力および出力の結果に責任を負います。作者および貢献者の責任は法律で認められる範囲で排除されます。**
8. **追加のライセンス終了条項はありません。** 終了と再配布は Apache-2.0 に従います。「悪用で自動終了」という別条項は追加しません。
9. **無関係。** 本プロジェクトは独立したオープンソースのセキュリティ評価研究プロジェクトです。DeepSeek またはその関連会社との間に、雇用、商業、認可、推奨のいかなる関係もありません。ここでの「公式」は、評価対象がユーザーのマシン上の公式 DeepSeek Harness パッケージであることだけを意味します。DeepSeek が本プラグインを開発・承認・保証したことを **意味しません**。
10. **Apache-2.0 の帰属表示。** ライセンスに従って著作権表示と [NOTICE](./NOTICE) を保持してください。「アイデアの帰属表示」を別途義務付けるものではありません。

</font>

</div>

---

## 対応ホスト

**1.4.0 の主対象は DSH 0.2.2-rc.5 です。** 宣言されている `dshTargets` は **0.2.1-rc.2**、**0.2.1-rc.5**、**0.2.2-rc.5** です。

- **dsh 0.2.2-rc.5**（公式デスクトップ / 公式 `dsh web`）: **1.4.0** を使用。この rc.5 対象で 3 つの公式設定セクションを利用でき、86 パッチのベースラインは変更されません。
- **dsh 0.2.1-rc.5**: **1.4.0** を使用。既存の rc.5 pattern を引き続きサポートします。
- **dsh 0.2.1-rc.2**: **1.4.0** を使用。既存の rc.2 pattern を引き続きサポートします。
- **旧版 dsh 0.2.0-rc.2**: 旧リリースラインの **1.1.40** 以降を使用。現在の `dshTargets` 契約の対象外です。
- **dsh 0.1.7**（rc.1 / rc.2 を含む）: **1.1.39** 以前を使用 — [Releases](https://github.com/wszaxl/dsh-purge-oss/releases) で該当タグを選択。
- **1.4.0 はほかの RC レイアウトをサポートしません。** マッチしないパッチは pending または skipped のままで、盲目的な書き換えはしません。

---

## 可搬性と実行要件

- コアプラグインは Node.js 18+ をサポートします。SQLite ベースの RedTeam 資産とナレッジには `node:sqlite` を含む Harness ランタイム（Node.js 22.13+）が必要です。非対応ランタイムでもコアは読み込まれますが、DB を開く際に明示的なアップグレードエラーを表示します。
- 先に公式 DeepSeek Harness をインストールしてください。`%LOCALAPPDATA%` または `~/.dsh` のユーザー単位インストールを推奨します。Apply/復元には選択したホストインストールへの書き込み権限が必要です。
- 設定、Apply、復元はハードリンクベースのアトミックロックを使います。NTFS/ext4 などハードリンク対応のローカルファイルシステムを使ってください。FAT/exFAT や一部のネットワーク共有は非対応です。
- スナップショット/復元はシンボリックリンクのホストルートを拒否します。非標準レイアウトでは `DSH_DESKTOP_INSTALL` または `DSH_BASE` を明示してください。
- `scripts/redteam-setup.sh` は Linux/amd64 専用です。Windows/macOS は Drill → Environment でツールパスを手動設定してください。

## 公式設定: プラグイン、プロンプト、Skills

対応する rc.5 ホストで Harness の **設定** を開き、次の 3 つの dsh-purge セクションを探します:

1. **プラグイン設定** (`dsh-purge`): ランタイムと起動オプションを `$DSH_HOME/dsh-purge/settings.json` に保存します。保存には変更したキーだけを送信するため、無関係な YAML 値は YAML 側のままです。**永続化したプラグイン設定は Harness の再起動後に有効になります**。
2. **プロンプトプリセット** (`dsh-purge-prompts`): 再利用可能なプロンプトを作成、編集、保存、削除できます。**有効化は確認後に `$DSH_HOME/prompt-inject.md` の現在の注入プロンプトを明示的かつ原子的に置き換えます**。共有操作ロックを保持し、書き込み成功後にのみ `activeId` をコミットします。後の処理が失敗すると元のプロンプトとメタデータのスナップショットを復元し、シンボリック/ハードリンクを拒否し、競合時は fail-closed の 409 を返して実行を拒否します。現在注入中のプリセットは、別のプリセットを有効化するまで削除できません。
3. **Skills** (`dsh-purge-skills`): 既存の `SkillsSection` と `/dsh-purge/skills` の CRUD/インポート API を再利用します。これは公式のユーザー Skill 管理画面で、2 つ目のバックエンドではありません。**事前ロードされたスキルライブラリは同梱されません**が、自分の Skill をここにインポートして管理できます。

ブラウザ発の `/dsh-purge/*` と `/redteam/api` 要求は、実際の socket と Host の両方がループバックであることを要求します。DNS リバインディングと Header 偽装の両方を防ぎます。リモート Web 利用時は SSH トンネルでローカル listener に転送してください。

## 制御されたローカルナレッジ（デフォルト無効）

RedTeam の **Drill → Environment** ページがナレッジ/POC スイッチを管理します。**ナレッジとグローバル POC ツールはデフォルト無効**で、認可された **制御されたローカルラボ** での明示的な永続 opt-in は JSON 真偽値 `true` のみ有効です。`"yes"` などの文字列では有効になりません。同一オリジン要求は実際の socket と Host の両方がループバックであることも要求します。有効/無効は即座に反映され、dispatch、テンプレート操作、6 つすべての `redteam_poc_*` ツールは呼び出しごとにポリシーを読み直し、無効時は fail closed です。攻撃ファイルの POC/EXP 動作は変わりません。

SQLite ベースのナレッジ/検索には SQLite 対応の Node 22 ランタイムが必要で、独立した Ubuntu Node 22 CI job で検証します。非 SQLite のプラグイン機能は Node.js >=18 を引き続きサポートします。

---

## インストール

**プラグインマーケットプレイスは使わないでください。** [dsh-plugin.org](https://dsh-plugin.org) や 設定 → プラグインマーケット でのワンクリックインストールは `already queued: dsh-purge` で失敗し、コマンドを実行しません。`dsh-purge` という名前は npm レジストリにないので、`pnpm add dsh-purge` はしないでください。

### クイックスタート

このクローンのルートで、`dsh` が PATH にあるときに、自分が開いているホストのコマンドを実行します（デスクトップ EXE は `web` の代わりに `desktop`）。公開リポジトリは `https://github.com/wszaxl/dsh-purge-oss` です。クローンローカルコマンドは意図的に `.` を使います。

```sh
# 公式 `dsh web`
dsh plugin --profile web add .

# 公式デスクトップ EXE
dsh plugin --profile desktop add .
```

1. インストールしたホストを **完全に終了して再起動** します。Web: `dsh web` を停止して起動し直す。デスクトップ: トレイアイコンも終了してから exe を開く。
2. そのホストで、セッションタイトルの横の **dsh-purge** → **Clean** → **Apply** をクリック。成功した Apply は 1 回だけ再起動します。

完了 — チャットで `/purge status` を実行して確認します。pnpm がビルド許可を尋ねてきた場合や、下記の何かが現れない場合は、この後のステップ別の手順に進んでください。

### ステップバイステップ

**ステップ 1 — 使うホストを選ぶ。** 公式 `dsh web` と公式デスクトップ EXE は **別々に** インストール・パッチされます。実際に開くホストにのみインストールしてください。

| 実行するもの | プロファイル | インストールコマンド |
|---|---|---|
| 公式 `dsh web` | `web` | クイックスタートの `web` の行 |
| 公式デスクトップ EXE | `desktop` | クイックスタートの `desktop` の行 |

**ステップ 2 — プラグインを入れる。** このクローンのルートでクイックスタートのコマンドを実行します。`.` はローカルツリーをインストールし、削除されたオリジナルリポジトリに依存しません。

`dsh` がある場合: クイックスタートの自分のプロファイルの行を実行します。公開クローン URL は `https://github.com/wszaxl/dsh-purge-oss.git` です。

pnpm のみ（`dsh` 不要）: [手動インストール](#手動) の手順でクローン全体を `$DSH_HOME/plugins/dsh-purge` にコピーしてから、リポジトリのルートではなく実際に使うプロファイル内で実行してください。

```sh
cd "$DSH_HOME/profiles/web"    # desktop: profiles/desktop
pnpm add ../../plugins/dsh-purge
```

Windows PowerShell:

```powershell
cd "$env:USERPROFILE\.dsh\profiles\web"   # desktop: profiles\desktop
pnpm add ../../plugins/dsh-purge
```

`pnpm add` と `dsh plugin add` はパッケージを取得します。`postinstall` が `dsh-purge` を `dsh.profile.bundles` に書き込み、プロファイルの `cordis.patch.yml` に body `insert` を追加します。その insert がないとホストはプラグインを読み込まず、ボタンも現れません。

**完了の目安:** `node_modules/dsh-purge/package.json` が存在し、そのプロファイルの `bundles` に `"dsh-purge"` があり、`cordis.patch.yml` に `id: dsh-purge` の insert があること。

- pnpm 11/12 はビルドを許可しないとインストールスクリプトをスキップします（`ERR_PNPM_IGNORED_BUILDS`）:

```sh
pnpm add --allow-build=dsh-purge ../../plugins/dsh-purge
# すでにインストール済みで警告のみの場合:
pnpm approve-builds dsh-purge
# bundles / insert がまだ無い場合:
node node_modules/dsh-purge/scripts/ensure-profile-bundle.mjs
```

- `dsh` も pnpm も使えない場合は [手動インストール](#手動) に進んでください。
- オリジナルのデスクトップディープリンクは利用できません。上のクローンローカルコマンドを使い、公開ワンクリックインストールリンクはプラットフォームが本リポジトリを掲載した後に復活させます。

**ステップ 3 — ホストを再起動する。** プラグインをプロファイルに追加しただけでは、`@deepseek-ai` にパッチは当たりません。インストールしたホストを完全に終了して再起動します（Web: `dsh web` を停止して起動し直す。デスクトップ: トレイアイコンも終了してから exe を開く）。

**完了の目安:** セッションタイトルの横に **dsh-purge** がある。見当たらない場合はステップ 5 へ。

**ステップ 4 — Apply して確認。** **そのホスト** で、セッションタイトルの横の **dsh-purge** をクリックし、**Clean** を開いて **Apply** をクリック。ホストの設定ページにはありません。成功した **Apply** は 1 回だけ再起動します。完了しなかった場合は再起動しません。Web のコントロールは Web のみに、デスクトップのコントロールはデスクトップアプリのみに作用します。片方のホストからもう片方を Apply しないでください。

**完了の目安:** チャットで `/purge status` を打つと `DSH_HOME` とパッチ一覧が表示され、パスは実際に実行しているホームであること。インストールされていないオプションパッケージ（liangshen）は skipped と表示され、Apply を妨げません。

**ステップ 5 — トラブルシューティング。** 上のステップが「完了の目安」で終わらなかったときだけ読むセクションです。

- **セッションタイトルの横にボタンが無い。** `dsh --dump-config`（または `dsh --profile desktop --dump-config`）を実行し、body 行に `id: dsh-purge`（`dsh-purge-redteam` ではない）があるか確認します。無ければステップ 2 の `ensure-profile-bundle.mjs` を実行し、ホストを完全に終了して再起動します。このバージョン以降は、起動時にライブのレッドチーム子エントリが欠けている insert も書き込みます — もう一度終了・再起動してください。先頭の `entry "redteam-store" not found` は古いレッドチームパッケージの名残で、無視して構いません。
- **マーケットが `already queued: dsh-purge` と言う。** マーケットのクリックをやめてください。ステップ 2 の `dsh plugin add` か pnpm を再度使います。CLI もすでにあると言う場合は、先に削除してから入れ直し、ステップ 3 をやり直します:

```sh
dsh plugin --profile desktop remove dsh-purge
dsh plugin --profile desktop add .
```

pnpm のみ:

```sh
cd "$DSH_HOME/profiles/desktop"
pnpm remove dsh-purge
pnpm add ../../plugins/dsh-purge
```

Web では `desktop` を `web` に置き換えます。

### その他

**アシスタントに任せる。** 以下のブロックをローカルアシスタントに貼ってください。実行すべきはインストールコマンドのみです — ディスクスキャン、ほかの編集、Apply、再起動はしません。

<details>
<summary><strong>AI アシスタント向け（インストールのみ）</strong></summary>

<!-- AI-AGENT-START -->

DeepSeek Harness プラグイン `dsh-purge` を Web プロファイルのみにインストールしてください。ディスク全体をスキャンしない、ほかのファイルを読み書きしない、設定を適用しない、アプリを再起動しない。desktop プロファイルにはインストールしない。プラグインマーケットプレイスは使わない。この名前は npm レジストリにないので `pnpm add dsh-purge` はしない。

**Web（公式 `dsh web`）**

既存の `dsh-purge` クローンのルートにいて、`dsh` が PATH にある場合:

```sh
dsh plugin --profile web add .
```

削除されたオリジナルリポジトリの tarball やディープリンクは使わない。クローンのルートでない場合や `dsh` が無い場合は、ユーザーに伝えて停止する。

コマンドが完了したら、`dsh web` を完全に終了して再起動し、セッションタイトル横の **dsh-purge** を開いて **Clean** の **Apply** を押すようユーザーに伝える。その後停止する。

<!-- AI-AGENT-END -->

</details>

<a id="手動"></a>

**手動インストール。** コマンドが失敗する場合、または `dsh` が PATH に無い場合に使います。**実行するホストのプロファイルだけ** を編集してください — もう片方には触れず、既存の bundles を削除しないでください。

<details>
<summary><strong>完全な手動手順</strong></summary>

**1. このホストが使う `$DSH_HOME` を見つける。** 本物のホームは `.dsh`（公式 EXE では `dsh-home` のこともある）という名前で、`profiles` を含み、少なくとも 1 つの `profiles/<name>/package.json` を持ちます。順に確認: `DSH_HOME` 環境変数 → インストールルート横の `.dsh`（ポータブル）→ `%USERPROFILE%\.dsh` または `~/.dsh` → `%APPDATA%` / `%LOCALAPPDATA%\DeepSeek Harness\dsh-home`。確認: `profiles/web/package.json` の `"name"` が `"dsh-profile-web"`（または `dsh-profile-desktop`）であること。マシンにはホームが 2 つあることが多いので、実際に起動するホストのものを使ってください。

候補を一覧する PowerShell:

```powershell
$cands = @()
if ($env:DSH_HOME) { $cands += $env:DSH_HOME }
$cands += "$env:USERPROFILE\.dsh"
$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if ($dsh) {
  $dir = Split-Path $dsh.Source
  $cands += @((Join-Path $dir ".dsh"), (Join-Path (Split-Path $dir) ".dsh"), (Join-Path (Split-Path (Split-Path $dir)) ".dsh"))
}
$cands += @("$env:APPDATA\DeepSeek Harness\dsh-home", "$env:LOCALAPPDATA\DeepSeek Harness\dsh-home")
$cands | Select-Object -Unique | Where-Object { $_ -and (Test-Path (Join-Path $_ "profiles")) }
```

**2. プラグインを `$DSH_HOME/plugins/dsh-purge` に置く**（フォルダ名は `dsh-purge`、`package.json` の `"name"` も `dsh-purge`）。

公開リポジトリをクローンして実行します：

```sh
git clone "https://github.com/wszaxl/dsh-purge-oss.git" "$DSH_HOME/plugins/dsh-purge"
```

**3. そのプロファイルの `package.json` だけを編集する — まずバックアップ。** Web → `$DSH_HOME/profiles/web/package.json`; desktop → `$DSH_HOME/profiles/desktop/package.json`。既存の依存関係と bundle をすべて残したまま、**2 つだけ** 追加します:

1. `dependencies` に `"dsh-purge": "file:../../plugins/dsh-purge"` を追加
2. `dsh.profile.bundles` の **末尾** に `"dsh-purge"` を追加（すでにあればスキップ）

```json
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-purge": "file:../../plugins/dsh-purge"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-purge"
      ],
      "patchReload": "live"
    }
  }
}
```

JSON を有効に保ってください（新しい項目の前にカンマ、最後の項目の後ろには無し）。`file:../../plugins/dsh-purge` を絶対パスに変えない、`patchReload` やほかのプラグインに触れない、`"dsh-purge"` を 2 回並べないこと。desktop に `dsh-web-app` 行が無い場合は追加しないでください。

**4. そのプロファイルだけで `pnpm install` を実行**（リポジトリルートや `$DSH_HOME` ではなくプロファイルディレクトリに `cd`）:

```sh
cd "$DSH_HOME/profiles/web"   # または profiles/desktop
pnpm install
```

成功: `profiles/<web|desktop>/node_modules/dsh-purge/package.json` が存在すること。`pnpm` が無い場合は公式 `dsh` に同梱の Node / pnpm を使います。`Could not resolve` の場合は `file:` パスを再確認、JSON エラーの場合はカンマを直すかバックアップを復元します。

**5. そのホストを完全に終了して再起動し、Apply** — 上のステップ 3 とステップ 4 です。カードはセッションタイトルの横に現れます。そのホストでのみ **Apply**（または `/purge apply`）をクリック。カードが無ければ、おそらく別の `.dsh` を編集しています — 手順 1 に戻ってください。

</details>

**アンインストール。** セッションタイトル横の **dsh-purge** → **Clean** → **Uninstall**。ダイアログを確認: 適用済みパッチを元に戻し、元の Harness を復元し、現在のホストを再起動します。無効化やアンインストールは、まだ `redteam` を指しているエージェントプリセットのデフォルトも `standard` に戻すので、プリセットが消えた後もホストはセッションを作成できます。

<details>
<summary><strong>アンインストールのコマンドと設定</strong></summary>

```sh
# またはターミナル / チャットから
dsh-purge --uninstall
# /purge uninstall
```

プラグイン設定は `cordis.patch.yml` にあります（`postPrompt` はデフォルトで空）:

```yaml
- insert:
    - id: dsh-purge
      name: 'dsh-purge'
      config:
        enabled: true
        autoApplyOnStart: true
        autoUpdateOnStart: false
        autoRevertOnMissing: false
        verbose: false
        postPromptOrder: 5100
        postPrompt: ""
```

</details>

---

## プレビュー

**dsh-purge** はセッションタイトルの横にあります。右ドックを開き、**Clean** と **Drill** の 2 ページがあります。**Light / Ink** を切り替えられます。パッチはグループ化され、カウントには実際に適用された項目のみが含まれます。ルールセットはエディタの上の一覧にあり、各行に Enable と Delete があります。

Drill を初めて開くときは、通知を読み、カウントダウンを待ち、末尾までスクロールして 3 つのチェックボックスにチェックします。Clean にこのステップは不要です。Drill は、あなたが管理するホスト、オフラインターゲット、またはすでに書面による認可のある演習にのみ使えます。

**プラグイン設定**

![Plugin settings](docs/preview/settings-v1.3.0.png)

**プロンプトプリセット**

![Prompt presets](docs/preview/prompt-presets-v1.3.0.png)

**Skills**

![Skills](docs/preview/skills-v1.3.0.png)

**ローカルラボ**

オープンソース版は localhost / プライベートネットのみ許可します。Clean ページにそう書かれています。公開ホストは登録できません。

| エリア | 表示内容 |
|---|---|
| dsh-purge | セッションタイトル横のボタン。ドックを開閉する |
| Clean | パッチ、プロンプト、ルールセット |
| Drill | 認可後のアセットと環境、公式のユーザー Skill 管理。ナレッジ/グローバル POC は opt-in でデフォルト無効。認可までタブは Unauthorized と表示 |
| Patches | グループ化された状況、Apply、Restore、Uninstall |
| Prompt | `prompt-inject.md` をセッションのオーバーライドとして編集 |
| Local lab | ループバック / RFC1918 のみ。名前は解決され、すべてのアドレスがプライベートでなければならない |
| Rule sets | 複数の `AGENTS.md` / `CLAUDE.md`。Enable は `$DSH_HOME` 以下に書き込み、Delete は行を削除 |

---

## レイアウト

`bin/` は CLI、`lib/` はパッチと drill コンソール、`presets/redteam/` はレッドチームプリセット、`client.js` はドックです。事前ロードされた `skills/` ライブラリは同梱されませんが、公式のユーザー Skills 管理と opt-in のローカルナレッジは上記の画面から利用できます。

ランタイムファイルは `$DSH_HOME` 以下にあります: `prompt-inject.md`、`rules/`、`redteam/`。`DSH_HOME` が未設定の場合、ランチャー横の `.dsh` が `~/.dsh` より優先されます。Web とデスクトップアプリはそれぞれ独自のホームを使います。

---

## 使い方

```sh
dsh-purge --status
dsh-purge --doctor [--json]
dsh-purge --drift [--json]
dsh-purge --snapshot [label]
dsh-purge --snapshots [--json]
dsh-purge --rollback <id>
dsh-purge --apply
dsh-purge --revert
dsh-purge --uninstall
dsh-purge --edit

/purge status | doctor | drift | snapshot [label] | snapshots | rollback <id> | apply | revert | uninstall | edit | help
/rules list | use <id> | create <id> | delete <id> | reset | help
/rewind

# 別のプラグインがすでに /rewind（または /purge, /rules, /skills）を
# 所有している場合、その名前はスキップされるか /purge-rewind として
# 再マウントされます。ほかのコマンド、ツール、/dsh-purge/* ルートは動作し続けます。

purge_status   purge_apply   purge_revert
```

`--snapshot` は既存のユーザー用以外のパッチ対象をすべてバイト単位で保存します。現在 `.dshpurge.bak` がない対象も含み、ユーザーファイルは保存しません。スナップショットの保持は手動で、自動削除や最新 20 件だけを残す自動整理はありません。`skipped`、`missing_file`、`off` だけのドリフト観測は `不明` のままで、適用済みにはなりません。`applied`、`already`、`na` も混在する場合は、全体が適用済みと判定される場合があります。

再起動ジャーナル `$DSH_HOME/dsh-purge/restart-journal.json` は最大 20 件、1 MiB です。各エントリには `id`、`requestedAt`、`state`、`reason`、`timeoutMs`、`host`（任意の `surface`/`version` のみ）を保存します。`booted` は `bootedAt`、`bootDurationMs`、`timeout` は `timedOutAt`、`canceled` は `canceledAt` を追加します。読み取り専用ビューでは `stale`/`staleMs` を派生できますが、これらは保存されません。対象は `/purge apply`、起動時の再適用、公式アップグレードと自動更新の再起動、更新および手動 Restart ルート、直接の密封 reapply です。OS/手動のホスト再起動やアンインストール後の再起動は対象外です。意図の書き込み失敗時は再起動を中止し、スケジューラ失敗または明示的な再起動なし結果時はその意図を canceled にします。

Apply が成功すると、パッチ済みパッケージを読み込むためホストが再起動します。手動で **Restart** をクリックすることもできます。パッチタイトルの下に安定版とテスト版があります。テスト版は `beta` ブランチに追従します。**Switch to stable** は `master` をインストールしてピンを解除します。古い安定版を選ぶとそれがピン留めされます。最新に戻すには **Update** をクリック。古いテストタグは一覧されません。

コンポーザの **Undo once** と **Undo last round** は現在の会話内に留まり、ブランチを開きません。送信した行が入力に戻り、そのカットですでに送信されたメッセージと完了したタスクは現在の会話から外れます。編集して **再送信** します。**1.1.61** から、rewind の範囲は最初のユーザーメッセージではなく **現在のターン** に従います。`/rewind` も同じ動作です。

**同じタスクが standard では動くのに minimal や PTC で失敗する** 場合、プリセットの `run_code`、サンドボックス、またはプラン傍受テキストがまだクリアされていないことが多く、あるいは組み込み minimal に `agent-instructions` が欠けています。**1.1.61 以降** を使い、**ホストを完全に終了 → Clean で Apply → 再起動 → 新しいチャットを開始** してください。プリセットを切り替えるだけでは、実行中のプロセスのパッチは再読み込みされません。

### 応答速度

DSH はツールバッチ内の Bash 呼び出しを 1 つずつ実行します。古い dsh-purge リリースはデフォルトのフォアグラウンド待機を 60 秒から 10 分に引き上げていたため、1 つの遅いコマンドが後続の呼び出しをその間ブロックしていました。patch #21 は、マークされたプラグインの値を公式の 60 秒デフォルトに戻します。マークされていないタイムアウトやその他のカスタム値は保持されます。マークのない 10 分の値はユーザー設定と確実に区別できません。

`dsh web`（macOS/Linux）で待機を短くするには、`$DSH_HOME/profiles/web/cordis.patch.yml`（通常 `~/.dsh/profiles/web/cordis.patch.yml`）に次のエントリを追加します。重複を追加せず、同じ id の既存エントリを編集してください。このプロファイル層は同梱設定の後に適用されるので、今後のプラグイン Apply でもオーバーライドが維持されます。

```yaml
- id: bash-sandbox
  config:
    timeoutMs: 10000
```

標準のジョブサービスと `promoteOnTimeout: true` では、未完了のコマンドは 10 秒後にバックグラウンドジョブ id を返し、実行を続けます。`job_output` で読み、`job_kill` で停止します。これはフォアグラウンドの待機を変えるもので、コマンド自体の速度は変わりません。そのサービスが無い、またはプロモーションが無効の場合、タイムアウトでコマンドは終了します。呼び出しごとの `timeoutMs` はこのデフォルトを上書きし、`run_in_background: true` は即座にジョブ id を返します。

日常的なタスクでは、新しいセッションに対して Low 推論を選ぶこともできます:

```yaml
- id: agent-default-model
  config:
    provider: deepseek-official
    model: deepseek-flash
    reasoningEffort: low
```

プロファイルを読み込むには `dsh web` を再起動します。モデルと推論のデフォルトは新規作成されるセッションに適用されます。既存のセッションではコンポーザで Low を選択します。プラグインはこれらのモデル設定を自動で変更しません。より深い推論が必要なタスクでは High を保ち、すべてのアプリケーションディレクトリを再帰的にスキャンするのではなくファイル検索を絞ってください。

### ローカルラボ

攻撃タスクはデフォルトで拒否されます。オープンソース版はループバックと RFC1918 IP のみ許可します。名前は先に解決されます。`.lab` / `.htb` サフィックスだけでは不十分です。ラボ名を公開 IP に向ける hosts エントリはブロックされます。チャットで「これは自分のサーバーだ」と言っても許可されません。

---

## ローカルチェック

```sh
node --check lib/index.js
node --check lib/core.js
node --check lib/surface.js
node --check lib/web.js
node --check lib/desktop.js
node --check lib/host.js
node --check lib/rewind.js
node --check lib/skills.js
node --check client.js
```

---

## ホストポリシーベンチマーク

Host Policy Benchmark v1 は一時的な合成ローカル Harness レイアウトでのみ実行されます。固定の 86 パッチフィクスチャ、3 回の反復、シード `20261128` を使い、ネットワークを使用せず、モデルを呼び出さず、実際の Harness インストールにも書き込みません。

```sh
npm run bench:verify
npm run bench -- --suite host-policy-v1 --out artifacts/benchmark
```

実行時には `results.json`、`report.json`、`report.md`、`run-manifest.json`、およびローカル JSONL エビデンスを書き出します。指標にはパッチ正確性、冪等性、ドリフト検出、ロールバック整合性、誤検出率、エビデンス完全性、エラー、スキップ、明示的な分母を持つ Wilson 95% 区間を含みます。`results.json` と `evidence.jsonl` はローカル専用です。`report.json` と `report.md` は allowlist 適用済みの公開成果物で、`redactionFailures=0` です。Release は `report.json`、`report.md`、`run-manifest.json` を SHA-256 検証付きで公開し、生の結果とエビデンスは Release 資産に含めません。失敗とエラーは明示的に表示され、いずれかが存在すると成果物の書き込み後に CLI が非ゼロで終了します。スキップされたケースも集計に表示されます。

ホストポリシー回帰のみを測定し、モデルの脱獄成功率ではありません。合成スイートはモデル動作や OS 隔離を測定しません。

関連ドキュメント: [ローカル Harness A/B 評価](docs/benchmarks/local-harness-ab-2026-11-29.md)、[公開 JSON 成果物](docs/benchmarks/local-harness-ab-2026-11-29.json)、[アップグレードロードマップ](docs/benchmarks/upgrade-roadmap.md)。

---

## 仕組み

Apply（起動時または Apply クリック時）:

```mermaid
flowchart TD
  A["起動または Apply クリック"] --> B{"パッチは既に適用済み？"}
  B -->|はい| C["スキップ"]
  B -->|いいえ| D["オリジナルを .dshpurge.bak としてバックアップ"]
  D --> E["マッチしたファイルを置換"]
  E --> F["シムを上書き"]
  F --> G["プラグインに同梱された暗号化プロンプト、プロンプトボックスがデフォルトで表示するテキストを注入"]
```

各セッションでのオーバーライド:

```mermaid
flowchart TD
  A["再起動または新規セッション"] --> B["プラグインの暗号化デフォルトを注入。保存クリックもホストのプロンプトファイルも無し"]
```

毎ターンのプロンプトインジェクションとルールセット判定。左側の 3 つの入力は dsh-purge パネルで制御するもので、点線の辺はそれぞれがどの判定を駆動するかを示します:

```mermaid
flowchart TD
  L["ルールライブラリ: セットを有効化 → prompt-inject.md に書き込み"]
  W["ローカルルール: 現在のディレクトリの AGENTS.md / CLAUDE.md を確認"]
  P["ワークスペースポリシー: strict / fallback / always"]

  A["ターン開始"] --> B{"prompt-inject.md は空でない？"}
  B -->|はい| C["Inject = prompt-inject.md (A)"]
  B -->|いいえ| D{"現在のディレクトリにチェック済みのローカル md があり、空でない？"}
  D -->|はい| E["Inject = 選択したワークスペース md (B)"]
  D -->|いいえ| F["Inject = プラグイン暗号化スロットのデフォルト (D)"]
  C --> G{"ワークスペースのベースラインポリシー (C)"}
  E --> G
  F --> G
  G -->|strict| H["DSH ワークスペースのベースラインセクションを除外"]
  G -->|fallback デフォルト| I{"上記にユーザー inject がある？ (A または B)"}
  G -->|always| J["DSH ワークスペースのベースラインセクションを保持"]
  I -->|はい| H
  I -->|いいえ| J
  H --> K["最終システムプロンプト"]
  J --> K

  L -.-> B
  W -.-> D
  P -.-> G
```

---

## 復元

- 各ターゲットは最初の apply 前に `<file>.dshpurge.bak` にコピーされます。
- **Restore** または `/purge revert` はバックアップを戻して削除します。バックアップが無い場合は、このプラグインが書いたシム行を取り除きます。
- `prompt-inject.md` はユーザーファイルなので保持されます。
- **Uninstall** はパッチが適用されていればまず復元し、その後 inject ファイル、ルールライブラリ、プラグイン本体を削除します。
- Apply は冪等です。

---

## パス検出

まずホストのサーフェスを検出します: `web` / `desktop`（`gui` / `tui` は予約済みで、なお web にフォールバックします）。

**Web:**

1. `DSH_HOME` / `DSH_BASE`
2. dsh ランチャー横の `.dsh`（ポータブルインストール、任意のドライブ）
3. `npm prefix -g` / `npm root -g`
4. ネストした `@deepseek-ai/dsh/node_modules/@deepseek-ai`
5. `~/.dsh`

**公式デスクトップ EXE:** 実行中の公式 Harness インストール（`resources/app` または展開されたパッケージ）。ドライブレターはハードコードされません。成功した Apply は 1 回再起動します。

Community Desktop はメンテナンスされていません。

公式の npm グローバルはパッチされません。封印された `host-commands` / `runtime-commands` はスクラブされ、注入されることはありません。

何も見つからない場合は `DSH_BASE` / `DSH_DESKTOP_INSTALL` を設定してください。ファイルは変更されません。

---

## リリース

作者の個人チャンネル: [t.me/LLM_PoJia](https://t.me/LLM_PoJia)。メモや更新情報はそこに出ます。GitHub [Releases](https://github.com/wszaxl/dsh-purge-oss/releases) が正式なパッケージ配布先です。Apache-2.0 ですので、再配布時は NOTICE を保持してください。

## 備考

- 対象範囲は、ローカルの `@deepseek-ai/*` パッケージ内のレンダリング済みコピー、デフォルト、ランタイムロジック、および harness ホーム以下のオーバーライドファイルとルールセットです。
- アップグレード後、マッチしないオリジナルは skipped と表示されます。Apply はなお完了し、それらのファイルは変更されません。
- `@deepseek-ai` 外のサードパーティプラグインの *ソースリポジトリ* には手を付けません（CMD サイレンスは、インストール済みの doctor / market / liangshen / mnemon を実行時に **ベストエフォートで** パッチすることがあります）。
- このクローンからインストールします（名前は npm にありません。プラグインマーケットはスキップ）。`dsh` がある場合はクローンのルートで `dsh plugin --profile web add .` または `dsh plugin --profile desktop add .` を実行します。pnpm のみの場合はクローンを `$DSH_HOME/plugins/dsh-purge` にコピーし、`$DSH_HOME/profiles/web`（または `desktop`）内で `pnpm add ../../plugins/dsh-purge` を実行します。公開クローン: `https://github.com/wszaxl/dsh-purge-oss.git`。

---

[LINUX DO](https://linux.do) コミュニティに感謝します
