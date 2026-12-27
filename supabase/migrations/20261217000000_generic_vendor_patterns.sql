-- The generic categorizer, rebuilt as one ordered list of
-- "category => pattern" pairs that applies to every account.
--
-- * Order is priority: the first pattern that matches wins. Specific
--   brands and phrases come before generic words ("uber eats" before
--   "uber", "costco gas" before "costco", "auto clinic" before "clinic"),
--   and the loose point-of-sale prefixes (Square, Toast) come last.
-- * Patterns are case-insensitive Postgres regexes matched against the
--   merchant text, with "&amp;" decoded (bank feeds send "&amp;PIZZA").
--   \y is a word boundary: "\ywash\y" must not fire on "Washington".
-- * Only fills rows that have no category, never an investment account's
--   activity or a Zelle/P2P row, never a row already counted as a
--   transfer/card payment/investing/covered charge, and Income patterns
--   only match money coming in.
-- * Stamps category_source = 'rule' (the previous rewrite dropped that,
--   so vendor-matched rows were recorded as hand-picked).
-- * Account-specific keywords that used to live here (one person's
--   relatives, local shops) belong in that person's own
--   category_match_words, not in a list every account runs.
--
-- Categories are matched by name, so a pattern for a category an account
-- doesn't have (renamed or deleted) is simply skipped for that account.

create or replace function known_vendor_patterns()
returns table (ord integer, category_name text, pattern text)
language sql
immutable
as $$
  select
    i::integer,
    split_part(s, ' => ', 1),
    substring(s from position(' => ' in s) + 4)
  from unnest(array[
    -- ---------------------------------------------------------------
    -- Specific phrases that would otherwise hit a broader pattern below
    -- ---------------------------------------------------------------
    'Dining & takeout => uber\s*\*?\s*eats',
    'Dining & takeout => \ydoordash\y',
    'Dining & takeout => \ygrubhub\y',
    'Dining & takeout => \yseamless\y',
    'Dining & takeout => \ypostmates\y',
    'Dining & takeout => \yezcater\y',
    'Dining & takeout => \yswiggy\y',
    'Dining & takeout => \yzomato\y',
    'Dining & takeout => \ydeliveroo\y',
    'Dining & takeout => just\s*eat',
    'Transportation => costco\s+(gas|fuel)',
    'Transportation => sam.?s\s+club\s+(gas|fuel)',
    'Transportation => (kroger|safeway|giant|harris\s+teeter|meijer|hy-?vee)\s+fuel',
    'Transportation => walmart\s+(fuel|gas)',
    'Subscriptions => prime\s+video',
    'Subscriptions => amazon\s+prime|amzn\s+prime|prime\s+membership',
    'Subscriptions => kindle\s+unlimited|\yaudible\y',
    'Subscriptions => amazon\s+web\s+services|\yaws\.amazon',
    'Subscriptions => apple\.com\s*/\s*bill|\yitunes\y|\yicloud\y',
    'Subscriptions => walmart\s*\+|walmart\s+plus',
    'Entertainment => \yxbox\y|\yplaystation\y|\ypsn\y|\ynintendo\y|steam\s*(games|powered|purchase)',
    'Travel & other => travel\s+insurance',
    'Transportation => \ygeico\y|\yprogressive\y',
    'Transportation => auto\s+(repair|clinic|service|body|care|spa|center)',
    'Transportation => car\s*wash|\ywash\s*(&|and)\s*lube|nayax\s*wash',
    'Utilities => (gas|electric|water|power)\s+(company|co\y|utility|dept|department)',
    'Rent => des:rent',
    'Income => des:payroll|\ypayroll\y|direct\s+dep(osit)?\s+(payroll|salary)',

    -- ---------------------------------------------------------------
    -- Family remittance: international money transfer services
    -- ---------------------------------------------------------------
    'Family remittance => \ywise\y',
    'Family remittance => \yremitly\y',
    'Family remittance => \yxoom\y',
    'Family remittance => \yworldremit\y',
    'Family remittance => western\s+union',
    'Family remittance => \ymoneygram\y',
    'Family remittance => ria\s+money',

    -- ---------------------------------------------------------------
    -- Rent: property-management payment portals
    -- ---------------------------------------------------------------
    'Rent => \yrentcafe\y|\yyardi\y|\yappfolio\y|\yentrata\y|\ybuildium\y|rentpayment|\yclickpay\y|\yrent\s+payment',
    'Rent => ^ett\s*\*',
    'Rent => bilt\s+rent|zillow\s+rent',

    -- ---------------------------------------------------------------
    -- Utilities: phone, internet, power, water, trash
    -- ---------------------------------------------------------------
    'Utilities => \yverizon\y|\yfios\y',
    'Utilities => t-?mobile',
    'Utilities => \yat\s*&\s*t\y|\yatt\s*\*',
    'Utilities => \ycomcast\y|\yxfinity\y',
    'Utilities => \yspectrum\y|charter\s+comm',
    'Utilities => \ycox\s+comm',
    'Utilities => mint\s+mobile|visible\s+wireless|cricket\s+wireless|google\s*\*?\s*fi\y|us\s+mobile|boost\s+mobile|metro\s+by\s+t-?mobile',
    'Utilities => \ystarlink\y',
    'Utilities => dominion\s+energy|duke\s+energy|xcel\s+energy|national\s+grid|\yeversource\y|\ypseg\y|\ypepco\y|\yconed\y|con\s+edison|pg\s*&\s*e|pacific\s+gas|georgia\s+power|florida\s+power|puget\s+sound\s+energy|seattle\s+city\s+light|\yladwp\y|\ycomed\y|\yameren\y|\yentergy\y|\ybge\y',
    'Utilities => washington\s+gas|\ynicor\y|piedmont\s+natural|southern\s+company|\yspire\s+energy',
    'Utilities => waste\s+management|republic\s+services|\ywm\.com',
    'Utilities => \yutilit(y|ies)\y|\ysewer\y|water\s+bill|electric\s+bill',

    -- ---------------------------------------------------------------
    -- Groceries
    -- ---------------------------------------------------------------
    'Groceries => \ycostco\y',
    'Groceries => \ywalmart\y|^wmt\y|wal-mart',
    'Groceries => sam.?s\s+club|bj.?s\s+wholesale',
    'Groceries => trader.?s?\s+joe',
    'Groceries => whole\s+foods|wholefds',
    'Groceries => \ysafeway\y|giant\s+food|\ygiant\s+eagle|harris\s+teeter|\ykroger\y|\ypublix\y|\yaldi\y|\ylidl\y|\ywegmans\y|\yh-?e-?b\y|food\s+lion|stop\s*&\s*shop|\yshoprite\y|\ymeijer\y|\ysprouts\y|\yalbertsons\y|\yvons\y|\yralphs\y|fred\s+meyer|\yqfc\y|hy-?vee|\ywinco\y|piggly\s+wiggly|market\s+basket|save-?a-?lot|food\s*4\s*less|smart\s*&\s*final|grocery\s+outlet|\ywinn-?dixie\y|\yjewel-?osco\y|\yshaws\y|\ytops\s+markets|\yweis\s+markets|\yingles\y|\yfood\s+city\y|\yhannaford\y|\ymariano.?s\y|\yfresh\s+market',
    'Groceries => \yh\s*mart\y|99\s+ranch|patel\s+brothers|\yapna\s+bazar|\ymitsuwa\y|\ylotte\s+plaza|\yweee\y|\ygreat\s+wall\s+supermarket',
    'Groceries => \yinstacart\y|amazon\s+fresh|amzn\s+fresh|\yfreshdirect\y|\yimperfect\s+foods|\ymisfits\s+market',
    'Groceries => \ygrocer(y|ies)\y|\ysupermarket\y|\ysupermercado\y|farmers.?\s+market|\ybutcher\y|\yhalal\s+meat',

    -- ---------------------------------------------------------------
    -- Dining & takeout: national chains first, then generic words
    -- ---------------------------------------------------------------
    'Dining & takeout => \ystarbucks\y|\ydunkin\y|\ypeet.?s\s+coffee|tim\s+hortons|dutch\s+bros|caribou\s+coffee|blue\s+bottle|\yphilz\y|la\s+colombe|\ytatte\y|\ypret\s+a\s+manger|\ycoffee\s+bean',
    'Dining & takeout => \ychipotle\y|\yqdoba\y|\ymoe.?s\s+southwest|\ysweetgreen\y|\ycava\y|\ymezeh\y|\ychopt\y|just\s+salad|\ypotbelly\y|jimmy\s+john|jersey\s+mike|firehouse\s+subs|\ysubway\y|\ypanera\y|\ynoodles\s*&\s*co',
    'Dining & takeout => mcdonald|chick.?fil.?a|\ywendy.?s\y|taco\s+bell|burger\s+king|panda\s+express|shake\s+shack|five\s+guys|in-?n-?out|\ypopeyes\y|\ykfc\y|\yjollibee\y|\ywingstop\y|buffalo\s+wild\s+wings|raising\s+cane|\yzaxby|\ybojangles\y|\ywhataburger\y|sonic\s+drive|jack\s+in\s+the\s+box|carl.?s\s+jr|\yarby.?s\y|\yculver.?s\y|dairy\s+queen|\ysmashburger\y|habit\s+burger|steak\s*n\s*shake|white\s+castle|el\s+pollo\s+loco|del\s+taco|\ytorchy.?s\y|\ynando.?s\y|\yjinya\y',
    'Dining & takeout => domino.?s\y|pizza\s+hut|papa\s+john|little\s+caesars|papa\s+murphy|blaze\s+pizza|mod\s+pizza|marco.?s\s+pizza|&\s*pizza',
    'Dining & takeout => \yihop\y|denny.?s|waffle\s+house|cracker\s+barrel|olive\s+garden|\yapplebee|\ychili.?s\y|outback\s+steak|texas\s+roadhouse|red\s+lobster|cheesecake\s+factory|p\.?\s*f\.?\s*chang|\yfirst\s+watch',
    'Dining & takeout => krispy\s+kreme|auntie\s+anne|\ycinnabon\y|baskin|cold\s+stone|\ycrumbl\y|insomnia\s+cookies|\ylevain\y|\yeggslut\y|paris\s+baguette|tous\s+les\s+jour|\y85\s*c\s+bakery|\yheytea\y|gong\s+cha|kung\s+fu\s+tea|\ychatime\y|tiger\s+sugar|\ysharetea\y|\yinkd\y|\yinkind\y',
    'Dining & takeout => abc\s+store',
    'Dining & takeout => \yrestaurant|\yrestaurante\y|\ycafe\y|\ycafé\y|\ycoffee\y|\yespress|\ybakery\y|\ybakehouse\y|\ypatisserie\y|\yboulangerie\y|\ycreperie\y|\ypizzeria\y|\ypizza\y|\yburgers?\y|\ygrill\y|\ybistro\y|\ybrasserie\y|\ydiner\y|\ydeli\y|\ytaqueria\y|\ytacos?\y|\ysushi\y|\yramen\y|\ypho\y|\ynoodles?\y|\ydumplings?\y|\ykitchen\y|\ycantina\y|\ytavern\y|\ypub\y|\ybrewery\y|\ybrewing\y|\ytaproom\y|wine\s+bar|sports\s+bar|\ysteakhouse\y|\ybbq\y|\ybarbe?cue\y|\ysmokehouse\y|\ywings\y|\yk[ae]bab\y|\yshawarma\y|\yfalafel\y|\ygyros?\y|\ycurry\y|\ybiryani\y|\ytandoor|\ymasala\y|\ydosa\y|\ythai\y|indian\s+(cuisine|cusine|restaurant|grill|kitchen|bistro)|\ylebanese\y|\ymediterranean\y|middle\s+eastern|hot\s*pot|dim\s+sum|bubble\s+tea|\yboba\y|tea\s+house|\yjuice\y|\ysmoothie|frozen\s+yogurt|\yfroyo\y|\ygelato\y|ice\s+cream|\ycreamery\y|\ydonuts?\y|\ydoughnuts?\y|\ybagels?\y|\ydesserts?\y|\yeatery\y|food\s+truck|\ycanteen\y|\ycafeteria\y|\ysodexo\y|\yaramark\y',

    -- ---------------------------------------------------------------
    -- Transportation: fuel, EV charging, parking, transit, tolls, rides,
    -- car care and rentals
    -- ---------------------------------------------------------------
    'Dining & takeout => \y7-?eleven\y|\ywawa\y|\ysheetz\y',
    'Transportation => \yexxon(mobil)?\y|\ymobil\y|\yshell\s+(oil|service|\d)|^shell\y|\ychevron\y|\ytexaco\y|\ysunoco\y|\yspeedway\y|\yracetrac\y|circle\s*k|\yvalero\y|\ycitgo\y|union\s+76|^76\y|phillips\s+66|\yconoco\y|\ymarathon\s+petro|\ygulf\s+oil|\yarco\y|\yquiktrip\y|\ycasey.?s\s+general|\ybp#|^bp\s',
    'Transportation => gas\s+station|\yfuel\y|\ygasoline\y',
    'Transportation => \ychargepoint\y|electrify\s+america|\yevgo\y|tesla\s+supercharg|blink\s+charging',
    'Transportation => \yparking\y|\yparkwhiz\y|\yspothero\y|park\s*mobile|^parkmobile|\ypaybyphone\y|passport\s+parking|park\s*\*\s*meter|parking\s+meter|\ymetropolis\y|laz\s+parking|\ysp\s*\+|\ypmusa\y|\ygarage\y',
    'Transportation => \ywmata\y|^metro$|\ymetro\s+(\d+|washington)|^smartrip|\ymta\y|\yomny\y|\ybart\y|\yclipper\y|\ysepta\y|\ymbta\y|\yventra\y|\ymarta\y|\ytrimet\y|sound\s+transit|\yorca\s+card|\ycharmpass\y|nj\s*transit|\ypath\s+tapp|\yamtrak\y|\ygreyhound\y|\ymegabus\y|\yflixbus\y|\yvia\s+rail',
    'Transportation => e\s*-?\s*z\s*pass|\ysunpass\y|\yfastrak\y|\ytxtag\y|peach\s+pass|\yi-?pass\y|\ytolls?\y|toll\s+road',
    'Transportation => uber\s*\*?\s*trip|^uber\y|\yuber\s*\*|\ylyft\y|\ycurb\s+mobility|\yrevel\y',
    'Transportation => \ylime\s*\*|\ylime\s+ride|li\.me|\ybird\s+app|citi\s+bike|\ydivvy\y|capital\s+bikeshare|\ycapbike\y',
    'Transportation => jiffy\s+lube|\yvalvoline\y|pep\s+boys|\yautozone\y|o.?reilly\s+auto|advance\s+auto|napa\s+auto|\yfirestone\y|\ygoodyear\y|discount\s+tire|\ymidas\y|\ymeineke\y|\ysafelite\y|\ytires?\y|\ysmog\s+check|emissions\s+test',
    'Transportation => \ydmv\y|\ymvd\y|motor\s+vehicles?',
    'Transportation => enterprise\s+rent|\yhertz\y|\yavis\y|budget\s+rent|national\s+car|\yalamo\s+rent|\ysixt\y|\yturo\y|\yzipcar\y|\ygetaround\y|u-?haul',

    -- ---------------------------------------------------------------
    -- Travel & other: flights, lodging, booking sites, sights and parks
    -- ---------------------------------------------------------------
    'Travel & other => \yairbnb\y|\yvrbo\y|\yexpedia\y|booking\.com|hotels\.com|\ypriceline\y|\ykayak\y|\yedreams\y|trip\.com|\yagoda\y|\yhopper\y|chase\s+travel',
    'Travel & other => united\s+air|american\s+air|delta\s+air|southwest\s+air|\yjetblue\y|alaska\s+air|spirit\s+air|frontier\s+air|\yallegiant\y|air\s+canada|british\s+airways|\ylufthansa\y|\yemirates\y|qatar\s+air|air\s+india|\yryanair\y|\yeasyjet\y|\yvueling\y|\yklm\y|air\s+france|turkish\s+airlines|\yindigo\s+air|singapore\s+air|cathay\s+pacific|\yetihad\y|virgin\s+atlantic',
    'Travel & other => \ymarriott\y|\yhilton\y|\yhyatt\y|\yihg\y|holiday\s+inn|best\s+western|\ywyndham\y|la\s+quinta|motel\s*6|hampton\s+inn|\ysheraton\y|\ywestin\y|residence\s+inn|embassy\s+suites|\yhotels?\y|\yinn\y|\ymotel\y|\yresort\y|\yhostel\y|\ylodge\y',
    'Travel & other => national\s+park|natl\s+park|nps\.gov|recreation\.gov|state\s+park|\ymuseu|\ycathedral\y|\ycaverns?\y|\yzoo\y|\yaquarium\y|\ybotanical\y|\yferr(y|ies)\y|duty\s+free|global\s+entry|tsa\s+pre',

    -- ---------------------------------------------------------------
    -- Entertainment
    -- ---------------------------------------------------------------
    'Entertainment => \yamc\y|\yregal\y|\ycinemark\y|\yfandango\y|\ycinema\y|\yimax\y|alamo\s+drafthouse|\ytheat(er|re)\y',
    'Entertainment => ticketmaster|\ystubhub\y|\yseatgeek\y|\yeventbrite\y|\yaxs\.com|live\s+nation|\yvivid\s+seats',
    'Entertainment => \ytopgolf\y|dave\s*&\s*buster|main\s+event|\ybowl(ing|ero)\y|escape\s+room|\yarcade\y|mini\s+golf|\ygolf\y|\ykaraoke\y|\yconcert\y',
    'Entertainment => \ytwitch\y',

    -- ---------------------------------------------------------------
    -- Subscriptions: streaming, software, news, fitness memberships
    -- ---------------------------------------------------------------
    'Subscriptions => \ynetflix\y|\yhulu\y|\yspotify\y|disney\s*(plus|\+)|hbo\s*max|\ymax\.com|paramount\s*(\+|plus)|\ypeacock\y|youtube\s*(premium|tv|music)|\ysling\s+tv|\yfubo\y|apple\s+tv|apple\s+music|\ycrunchyroll\y|\ytidal\y|\ysiriusxm\y|\ypandora\y',
    'Subscriptions => google\s*\*?\s*(storage|one|play|youtube|workspace|gsuite|cloud)|\ydropbox\y|\ymicrosoft\y|\ymsft\s*\*|\yadobe\y|\ycanva\y|\ynotion\y|\ygithub\y|\yvercel\y|\ynetlify\y|\yheroku\y|\ydigitalocean\y|\yopenai\y|\ychatgpt\y|claude\.ai|\yanthropic\y|\ycursor\y|1password|\ylastpass\y|\ybitwarden\y|nordvpn|expressvpn|name-?cheap|\ygodaddy\y|\ysquarespace\y|\ywix\.com|\ylinkedin\y|\ypatreon\y|\ysubstack\y|\ygrammarly\y|\yzoom\.us|\yslack\y|\yfigma\y|\ycalendly\y',
    'Subscriptions => nytimes|new\s+york\s+times|\ywsj\y|wall\s+street\s+journal|washington\s+post|\ywashpost\y|the\s+atlantic|the\s+economist|\ymedium\.com',
    'Subscriptions => \yduolingo\y|\yheadspace\y|calm\.com|\ypeloton\y|\ystrava\y|planet\s+fitness|la\s+fitness|\yequinox\y|orangetheory|crunch\s+fitness|anytime\s+fitness|\yymca\y|\yclasspass\y|\ygym\y',

    -- ---------------------------------------------------------------
    -- Shopping
    -- ---------------------------------------------------------------
    'Shopping => \yamazon\y|\yamzn\y|amazon\.com',
    'Shopping => apple\s+(online\s+)?store|apple\.com',
    'Shopping => \ytarget\y|\yebay\y|\yetsy\y|\ytemu\y|\yshein\y|\yaliexpress\y|\ywayfair\y|\yikea\y|\yoverstock\y|\ychewy\y',
    'Shopping => home\s+depo|lowe.?s\y|\ymenards\y|ace\s+hardware|true\s+value|harbor\s+freight',
    'Shopping => best\s*buy|micro\s+center|\ynewegg\y|b\s*&\s*h\s+photo|\ygamestop\y',
    'Shopping => tj\s*maxx|\ytjx\y|\ymarshalls\y|\yhomegoods\y|\yburlington\y|ross\s+(stores|dress)|kohl.?s\y|macy.?s\y|\ynordstrom\y|old\s+navy|\yzara\y|\yh\s*&\s*m\y|\yuniqlo\y|\ylululemon\y|\ynike\y|\yadidas\y|under\s+armour|foot\s+locker|dick.?s\s+sporting|\yrei\s|\yrei\.com|\ycostco\.com|ray-?ban|value\s+village|\ygoodwill\y|\ysavers\y',
    'Shopping => \ysephora\y|\yulta\y|bath\s*&\s*body|\yglossier\y',
    'Shopping => \ycvs\y|\ywalgreens\y|rite\s+aid|\ypharmacy\y|\yduane\s+reade',
    'Shopping => dollar\s+(tree|general)|family\s+dollar|five\s+below|super\s+dollar|99\s+cents|\yminiso\y|\ydaiso\y|\ymuji\y',
    'Shopping => \ystaples\y|office\s+depot|\ymichaels\y|\yjoann\y|hobby\s+lobby|barnes\s*&\s*noble|container\s+store|bed\s+bath',
    'Shopping => \yklarna\y|\yafterpay\y|\yaffirm\y|\ypaypal\s*\*\s*pypl\s+payin4|\ysezzle\y',

    -- ---------------------------------------------------------------
    -- Gifting: flowers, gift shops, donations
    -- ---------------------------------------------------------------
    'Gifting => 1-?800-?flowers|\yftd\y|edible\s+arrangements|\yflorist\y|\yhallmark\y|\ygofundme\y|\ydonation\y|\ycharity\y|red\s+cross|\yunicef\y',

    -- ---------------------------------------------------------------
    -- Other: bank fees and interest charges, postage, personal care,
    -- health, insurance, taxes and government fees
    -- ---------------------------------------------------------------
    'Other => service\s+charge|interest\s+charge|late\s+fee|annual\s+(membership\s+)?fee|foreign\s+transaction\s+fee|\yoverdraft\y|maintenance\s+fee|\yatm\s+fee|returned\s+item\s+fee|wire\s+(transfer\s+)?fee',
    'Other => \yusps\y|\yups\s*\*|ups\s+store|\yfedex\y|\ydhl\y',
    'Other => \ybarber|hair\s*cuttery|great\s+clips|\ysupercuts\y|sport\s+clips|\ysalon\y|\ynails?\y|\ywaxing\y',
    'Other => locksmith|\ykeyme',
    'Other => urgent\s+care|\yclinic\y|\ydental\y|\ydentist\y|\ymedical\y|\yhospital\y|\ylabcorp\y|quest\s+diagnostics|\yoptometr|eye\s+care|\yhealth\y|\ydoctor\y|\yphysician\y|\ytherapy\y',
    'Other => \yinsurance\y|american\s+strategic|\ylemonade\y|\yjetty\y|\yassurant\y|\ystate\s+farm\y|\yallstate\y',
    'Other => \yirs\y|usataxpymt|treas\s+tax|tax\s+payment|franchise\s+tax|\ycomptroller\y|dept\s+of\s+revenue|department\s+of\s+revenue|county\s+(treas|tax)',
    'Other => \ytranscripts?\y|\yparchment\y|\ynotary\y',

    -- ---------------------------------------------------------------
    -- Point-of-sale prefixes: weakest signal, so last
    -- ---------------------------------------------------------------
    'Dining & takeout => tst\s*\*',
    'Dining & takeout => sq\s*\*'
  ]) with ordinality as u(s, i)
$$;

create or replace function apply_known_vendor_patterns() returns integer
language sql
security invoker
as $$
  with pats as (
    select p.ord, p.pattern, c.id as category_id, c.kind
    from known_vendor_patterns() p
    join categories c on c.owner_id = auth.uid() and c.name = p.category_name
  ),
  best as (
    select distinct on (t.id) t.id, p.category_id
    from transactions t
    left join accounts a on a.id = t.account_id
    join pats p on replace(t.merchant, '&amp;', '&') ~* p.pattern
    where t.owner_id = auth.uid()
      and t.category_id is null
      and t.transfer_partner_id is null
      and (t.flow is null or t.flow in ('spend', 'refund', 'income'))
      and (p.kind <> 'income' or t.amount > 0)
      and not (t.merchant ilike '%zelle%' or coalesce(t.note, '') ilike '%zelle%')
      and coalesce(a.type::text, '') not in ('brokerage', 'hsa', '401k', 'roth_ira', 'ira')
    order by t.id, p.ord
  ),
  updated as (
    update transactions t
    set category_id = b.category_id,
        category_source = 'rule'
    from best b
    where t.id = b.id
    returning t.id
  )
  select count(*)::integer from updated;
$$;
