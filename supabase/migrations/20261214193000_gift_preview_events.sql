set local lock_timeout = '3s';

alter table public.rich_analytics_events
  drop constraint rich_analytics_events_event_type_check,
  drop constraint rich_analytics_events_buyer_action_check,
  drop constraint rich_analytics_events_campaign_context_check,
  add constraint rich_analytics_events_event_type_check check (event_type in (
    'page_view', 'gift_open', 'gift_reveal', 'gift_cta_click',
    'gift_personalize_start', 'gift_checkout_click', 'gift_sample_open', 'gift_preview_open',
    'organic_landing', 'organic_checkout_click'
  )),
  add constraint rich_analytics_events_buyer_action_check check (
    event_type not in ('gift_personalize_start','gift_checkout_click','gift_sample_open','gift_preview_open')
    or (gift_kind is null and gift_id is null and page is not null and (
      (event_type = 'gift_sample_open' and page = 'rich-gift')
      or (event_type = 'gift_checkout_click' and page = 'gift')
      or (event_type in ('gift_personalize_start','gift_preview_open') and page in ('rich-gift','gift'))
    ))
  ),
  add constraint rich_analytics_events_campaign_context_check check (
    campaign_ad is null or (gift_kind is null and gift_id is null and page is not null and (
      (event_type = 'page_view' and page in ('home','rich-gift','gift'))
      or event_type in ('gift_personalize_start','gift_checkout_click','gift_sample_open','gift_preview_open')
    ))
  );
