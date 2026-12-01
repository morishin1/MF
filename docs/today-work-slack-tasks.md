# ログイン後の今日の仕事とSlack依頼

## 利用手順

通常のメンバーはログイン直後に、公開された週のゴール、今日の優先タスク、Slackの依頼を確認できます。打刻と日報は同じカードの上部から開けます。

管理者、人事、責任者は「今週のゴール」で、社員ごとに部門のイシュー、到達点、完了条件、確認担当を設定して公開します。日別の仕事は手動でも設定できます。本人が開始した日や手動で組んだ計画は、既存のAIによる日別展開で置き換えません。本人は、自分が担当する未完了タスクを「今日に入れる」で最大3件の優先タスクにできます。

## Slackからの取り込み

1. マイグレーション `20261201232315_today_work_slack_tasks.sql` を対象のGWデータベースに適用し、アプリをデプロイします。
2. Slackアプリに `channels:history` を付けて対象ワークスペースへインストールし、取り込む社内の公開チャンネルに追加します。
3. 対象環境に次の値を設定します。

| 変数 | 値 |
|---|---|
| `SLACK_TASK_SIGNING_SECRET` | SlackアプリのSigning Secret |
| `SLACK_TASK_TEAM_ID` | 対象SlackワークスペースID |
| `SLACK_TASK_APP_ID` | 対象SlackアプリID |
| `SLACK_TASK_WORKSPACE_DOMAIN` | Slackのワークスペースドメイン（`8grp.slack.com` など） |
| `SLACK_TASK_TENANT_ID` | 対象GWテナントID |
| `SLACK_TASK_CHANNEL_IDS` | 取り込む社内公開チャンネルIDをカンマ区切り |
| `SLACK_TASK_MEMBERS` | SlackメンバーIDからGW社員IDへのJSONオブジェクト |

4. SlackのEvent Subscriptionsで、リクエストURLを対象サイトの `/api/slack/events` に設定し、Bot Eventとして `message.channels` を購読します。
5. 許可したチャンネルで、GWに紐づけた本人へ個人メンションを付けた投稿を使い、本人の「Slackからの依頼」に表示されることを確認します。

同じ投稿と担当者の組み合わせは1件です。Slackへの返信や再通知は発生しません。GWにはタスク名と投稿へのリンクを保存します。対象は新規に投稿されたメッセージの個人メンションです。
