-- Notification preferences.
--
-- content.account_preferences previously stored only the theme. These flags
-- let each wallet address opt in/out of notification categories. All flags
-- default to true so existing accounts keep receiving notifications.

alter table content.account_preferences
  add column if not exists notify_article_updates boolean not null default true,
  add column if not exists notify_review_activity boolean not null default true,
  add column if not exists notify_discussion_replies boolean not null default true,
  add column if not exists notify_followed_topics boolean not null default true;
