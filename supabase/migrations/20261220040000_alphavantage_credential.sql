-- The Alpha Vantage key (price history and exchange rates) can be entered in
-- Settings like the others, instead of only as a server setting.
alter type credential_provider add value if not exists 'alphavantage';
