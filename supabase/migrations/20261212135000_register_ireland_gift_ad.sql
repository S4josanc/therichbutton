insert into public.rich_campaign_ads (ad_code, source, medium, campaign, ad_title, target_city, active)
values ('dad-v1-ireland', 'meta', 'paid_social', 'christmas_2026', 'Dad. You did ask.', 'Ireland', true)
on conflict (ad_code) do nothing;
