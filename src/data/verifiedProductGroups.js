// Verified logical product groups for the price book.
//
// Each group lists product records (stable UUIDs, never merged or deleted in
// the database) that were checked to be the SAME physical product imported
// under slightly different supplier/OCR text. The price book shows one card per
// group, with the latest valid purchase across all members and their combined
// price history. Invoices and price_history rows keep their own product_id.
//
// A group is only listed after checking, for every member: same selling unit,
// same brand, same variant/flavour, same size/pack spec (supplier abbreviations
// such as "KD BMT" = "Kinh Đô bánh mì tươi" and OCR slips such as "dầu/dâu",
// "đèo/dẻo" expanded), and purchase prices on the same price level from the
// same supplier family. Matching display_name alone is never enough.
//
// Reviewed 2026-11-29 against the production catalogue (read-only):
// 70 display-name collisions among 643 active products; 66 groups verified,
// 6 collisions kept separate (see AMBIGUOUS_PRODUCT_GROUPS).
//
// To undo a group, delete its entry: every member shows as its own card again.
// The first id of each group is its stable group id (the member with the most
// recent paid purchase at review time).
export const VERIFIED_PRODUCT_GROUPS = Object.freeze([
  {
    label: "Bia Heineken Silver 250ml · LON",
    evidence: "2 tên gốc: Bia Heineken Silver 250x24C Ctn / BIA HEINEKEN SILVER 250X24C CTN 13; giá 10.792 – 14.917 ₫",
    productIds: [
      '3898fee2-cc97-409e-83b7-a564f4da80dd',
      'fcf12840-89e0-409e-8f5c-b58072463501',
    ],
  },
  {
    label: "Bia Heineken Silver 330ml · Lon",
    evidence: "2 tên gốc: BIA HEINEKEN SILVER 330X24C CTN / HEINEKEN SILVER CAN CASE 24*33cl VN; giá 18.792 ₫",
    productIds: [
      '45b09c2c-e0c0-45b9-a668-a57a27a7257f',
      '73aee1f9-898f-41b0-a948-70bbbe9c6e43',
    ],
  },
  {
    label: "Bia Larue Special 330ml · LON",
    evidence: "2 tên gốc: BIA LARUE SPECIAL 330X24C CTN 13 / Bia Larue Special 330x24C Ctn 13 SW; giá 10.750 ₫",
    productIds: [
      'ec557ca7-9417-4569-abbe-86e93f0db4ee',
      'ca374bd5-58b0-4a11-8e22-0ef6d50fec99',
    ],
  },
  {
    label: "Bia Tiger Crystal 250ml · LON",
    evidence: "2 tên gốc: Bia Tiger Crystal 250x24C SLK Ctn / BIA TIGER CRYSTAL 250X24C SLK CTN 13; giá 11.583 ₫",
    productIds: [
      '67a37775-7492-4795-b57c-90c31bca9e2c',
      '72515bf3-2453-4a18-8c1b-1a4c230073e0',
    ],
  },
  {
    label: "Bánh JBoy phô mai 31,6g · Hộp",
    evidence: "2 tên gốc: Bánhjboypm31,6g_wehvbd_4y26 / Bánhjboypm31.6g_wehvbd_4y26; giá 7.858 – 8.837 ₫",
    productIds: [
      '3960307c-b124-4203-89c0-c6bb5a162076',
      'db536964-f888-40fc-9082-a3067d7276f7',
    ],
  },
  {
    label: "Bánh bông lan Kinh Đô bơ nho 38g · CAI",
    evidence: "3 tên gốc: KINH đô bánh bông LAN BO NHO 38GR X 120G / KD BBL bo nho 38GR x 120G / KINH đô bánh bông LAN bơ NHO 38GR X 120G; giá 4.200 ₫",
    productIds: [
      '19935e23-a55f-42b4-b2d1-28405d2b578c',
      '31caf15f-7368-4d54-b8b1-6a6c73365b32',
      'e6ed61fb-77dd-494c-9baf-8258b1c8fe38',
    ],
  },
  {
    label: "Bánh bông lan Kinh Đô hạt socola 50g · Cái",
    evidence: "2 tên gốc: KD BBL hat socola 50GR x 80 / KINH đô bánh bông LAN HAT SOCOLA 50GR X 80; giá 5.900 – 6.000 ₫",
    productIds: [
      'e52da882-6899-4808-883b-07aa8b9ee0e4',
      '6d84d401-17b2-470e-ac85-52f8eefb0b8f',
    ],
  },
  {
    label: "Bánh bông lan Kinh Đô tròn cam 50g · Cái",
    evidence: "2 tên gốc: KD BBL tron cam 50GR x 80G / KINH đô bánh bông LAN TRON CAM 50GR X 80G; giá 6.000 – 7.900 ₫",
    productIds: [
      '18632e63-7baa-4817-82c8-008a1d5a0a0c',
      '9eb26423-7b82-4f51-9f4b-f0943c25d065',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô chà bông 70g · Cái",
    evidence: "3 tên gốc: KD BMT CHA BONG 70GR X40G / KINH đô bánh mì tươi CHA BONG 70GR X40G / KINH đô bánh mì tươi CHA BONG 70GR X 40G; giá 8.800 – 8.900 ₫",
    productIds: [
      '09dc5792-820b-409b-a153-0fe35b73fd91',
      '21bfd719-add9-4cdc-8cd5-7825c6a74813',
      'b177b5a3-d6fe-4206-94a8-55c7dddf8d90',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô lá dứa 40g · Cái",
    evidence: "2 tên gốc: KINH đô bánh mì tươi LA DUA 40GR X 90G / KD BMT la dua 40GR x 90G; giá 3.900 – 7.900 ₫",
    productIds: [
      'c44ffedd-1c08-40b6-8f0c-29a6234793a7',
      'fa62c8ae-bc72-4f7a-9a5e-c2257eb9b16e',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô siêu mềm socola 55g · Cái",
    evidence: "2 tên gốc: KD BMT sieu mem socola 55GR x 60G / KINH đô bánh mì tươi SIEU MEM SOCOLA 55GR X 60G; giá 6.000 ₫",
    productIds: [
      'bf561c4f-0c80-4f51-bcee-0b4f31229061',
      '56ccf7d4-1b61-4726-a85a-fa81a62e813e',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô socola 40g · Cái",
    evidence: "2 tên gốc: KINH đô bánh mì tươi SOCOLA 40GR X 90G / KD BMT socola 40GR x 90G; giá 3.900 – 5.900 ₫",
    productIds: [
      '508a5ef6-3c69-411a-bd8c-180e5135ca34',
      'ca14f813-7179-4208-ab63-fbe8c6fe8afc',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô ổ dài bơ sữa 80g · Cái",
    evidence: "2 tên gốc: KINH đô bánh mì tươi O DAI BO SUA 80GR X 50G / KD BMT o dai bo sua 80GR x 50G; giá 7.900 – 8.000 ₫",
    productIds: [
      '49c46a85-641e-4be9-ba69-a7803e2579ad',
      'f40478f0-2d75-4c9e-b794-961cd9eaefcc',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô ổ dài cà phê sữa dừa 80g · Cái",
    evidence: "3 tên gốc: KINH đô bánh mì tươi O DAI NHAN COFFEE , 80GR X 50G / KINH đô bánh mì tươi O DAI NHAN COFFEE 80GR X 50G / KD BMT O DAI NHAN COFFEE 80GR X 50G; giá 8.000 ₫",
    productIds: [
      'af7f86ad-0f69-42c8-9b03-093eaae01441',
      '09b7aea6-55d5-405a-92cf-7948c276eed8',
      '10698bf6-8124-461b-8de3-d6d02c92264b',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô ổ dài khoai môn 80g · Cái",
    evidence: "2 tên gốc: KINH đô bánh mì tươi O DAI KHOAI MON 80GR X 50G / KD BMT o dai khoai mon 80GR x 50G; giá 3.900 – 8.000 ₫",
    productIds: [
      '38580635-069a-4610-8eb5-fcd357da631b',
      'f800b73b-9b8d-4be6-88b3-ba086556c06a',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô ổ dài socola 80g · Cái",
    evidence: "2 tên gốc: KINH đô bánh mì tươi O DAI SOCOLA 80GR X 50G / KD BMT o dai socola 80GR x 50G; giá 5.900 – 8.000 ₫",
    productIds: [
      'ab84fefd-80be-4f84-af9e-9d0a6fbaa6e1',
      '126f0bd5-e2c9-45f7-b038-06c50e7554a3',
    ],
  },
  {
    label: "Bánh mì tươi Kinh Đô ổ sữa 55g · Cái",
    evidence: "2 tên gốc: KD BMT sieu mem bo sua 55GR x 60G / KINH đô bánh mì tươi SIEU MEM BO SUA 55GR X 60G; giá 3.900 – 6.000 ₫",
    productIds: [
      '9792a5e4-c288-45fe-bb91-da9c7412b206',
      '90260a2e-f400-4f00-8461-427e7923bdc1',
    ],
  },
  {
    label: "Bánh mì tươi tròn xẻ nhân bò Kinh Đô 70g · Cái",
    evidence: "3 tên gốc: KINH đô bánh mì tươi TRON XE NHAN BO 70GRX50G BKD / KINH đô bánh mì tươi TRON XE NHAN BO 70GR X 50G / KD BMT TRON XE NHAN BO 70GRX50G BKD; giá 5.900 – 8.900 ₫",
    productIds: [
      'b3cd760f-cf86-464c-9648-45c2d182d496',
      '47bd0b23-419b-4a0a-a7a7-fd67fb0e2336',
      '49ad4e73-4543-4055-b421-3e026fbcca96',
    ],
  },
  {
    label: "Bánh quy Gouté 4P · Hộp",
    evidence: "2 tên gốc: Bánh GOUTE 4P / Bánh GOUTE 4P (3y21); chỉ có dòng hàng tặng 0 ₫",
    productIds: [
      'fe3bd68c-bbe0-467f-a67e-18f2397b96f3',
      '221896d7-94b8-411b-8759-c26f5ca21381',
    ],
  },
  {
    label: "Bánh quy Gouté 8P · Hộp",
    evidence: "2 tên gốc: Bánh GOUTE 8P (3y21) / Bánh GOUTE 8P; giá 36.361 – 40.071 ₫",
    productIds: [
      'c9de15e6-0146-4098-872c-358664591242',
      'a063c13a-a93d-4de7-af7a-df9ae9137648',
    ],
  },
  {
    label: "Bánh quy MiZ socola 54g (2 gói x 27g) · Hộp",
    evidence: "2 tên gốc: Bánh MIZ SOCOLA 2P / Bánh MIZ SOCOLA 2p_4y22; giá 8.018 – 8.835 ₫",
    productIds: [
      '4467fd2d-124a-48e5-8c60-e592e515976c',
      'f28dc218-97f9-4780-b7e9-5b8635790769',
    ],
  },
  {
    label: "Cà phê Wake-Up Sài Gòn 24 gói x 19g · Bịch",
    evidence: "3 tên gốc: Cà phê WAKE UP sài gòn (qr) 20bịch X 24gói X 19GR / Cà phê WAKE UP sài gòn 20bịch X 24gói X 19GR / Cà Phê Wake Up Sài Gòn 20bịch X 24gói X 19gr; giá 46.268 – 47.300 ₫",
    productIds: [
      '1b23bab7-edb5-4307-b422-7c340312176d',
      '93d76485-8d0d-4cb9-af84-56466f941dc8',
      '94356d70-0de0-44d0-90ef-243b64f46eb5',
    ],
  },
  {
    label: "Cá xốt cà KOS 155g · Hộp",
    evidence: "2 tên gốc: Cà Xốt Cà Kos 155g / Cà xốt cà KOS 155G; giá 11.500 – 12.000 ₫",
    productIds: [
      '84e7dc79-23ca-42b4-b802-60d0e374802d',
      '32596661-3bae-478e-aa88-d231f0dbaa27',
    ],
  },
  {
    label: "Dầu hào PET 820g · chai",
    evidence: "2 tên gốc: Dầu hào pét 820GR / Dầu hào PET 820GR; giá 41.000 – 43.000 ₫",
    productIds: [
      '71139bee-f26c-41b7-aa0e-05321381bebc',
      'bf27a02e-7cbf-42f4-8519-f9b922d62ceb',
    ],
  },
  {
    label: "Gia vị kho thịt gói 50g · Gói",
    evidence: "2 tên gốc: Gia Vị Kho Thịt Gói 50g / GIA vị KHO thịt gói 50G; giá 5.500 – 6.001 ₫",
    productIds: [
      'd2fd5102-dc56-43fc-93e4-c7d0a806c403',
      'c5395fff-9a82-4fc7-851a-9c1e63614ce5',
    ],
  },
  {
    label: "Giấy vệ sinh lan dũng 6 cuộn tím, 1 bịch 12lốc · Bịch",
    evidence: "2 tên gốc: Giấy vệ SINH LAN dũng 6 cuộn tím, 1 bịch 12 lốc / Giấy vệ SINH LAN dũng 6 cuộn tim, 1 bịch 12 lốc; giá 493.920 – 504.001 ₫",
    productIds: [
      'eb3aa6bb-05e9-4989-9cdf-1ffdc3adf622',
      '3d70bfbd-b2e2-4c0a-b4f5-277050432669',
    ],
  },
  {
    label: "Kẹo dẻo AL Jelly tim nhỏ 24g · Dây",
    evidence: "3 tên gốc: AL kẹo đèo TIM NHO 24dâyx10gói X24G / AL kẹo dẻo TIM nhỏ-24dâyx10gx24g / AL JELLY tím NHO 24d/8x10x6g/24g; giá 37.519 – 39.202 ₫",
    productIds: [
      '3c03179f-719a-4d79-bdee-266c672db6a1',
      '5356b69e-aa0a-40cf-8b4f-4314fb1cf574',
      'e6ff8050-b87c-48c3-ade6-38e3b3e5881a',
    ],
  },
  {
    label: "Kẹo dẻo Chupa Chups Cool Cola 24g · Dây",
    evidence: "2 tên gốc: CC kẹo dẻo COOL COLA 24dâyx10góix24g / CC kẹo đèo COOL COLA 24dâyx10gói X24G; giá 38.568 – 40.003 ₫",
    productIds: [
      'f1afbd90-df20-4ffc-a664-5ee8ac3c1a7d',
      'd881b334-0331-4f5c-948a-190d3cde3d3a',
    ],
  },
  {
    label: "Kẹo dẻo Chupa Chups Maxi Tubes 24g · Gói",
    evidence: "3 tên gốc: CC k.đèo MAXI TUBES 24túi X 16gói X24G / Cck-dò MAXI UBES 24túix16gx8x24g / CC k.dẻo MAXI TUBES 24túix16góix24g; giá 64.035 ₫",
    productIds: [
      'b4b33101-ed76-4347-9190-19707692f2f5',
      'c89b0d61-1f73-407f-97e9-c4a0e0d3341f',
      'e6b33a3a-d87e-494b-bc5f-7d29393ddd62',
    ],
  },
  {
    label: "Kẹo dẻo Chupa Chups Topmix 24g · Dây",
    evidence: "2 tên gốc: CC kẹo dẻo TOPMIX 24dâyx10góix24g / CC kẹo đèo TOPMIX 24dâyx10gói X24G; giá 39.550 ₫",
    productIds: [
      'b4f7c8a0-e82f-4f7a-af16-bf6696144199',
      '3d5ef56d-98f4-489e-9107-2aa191fe2566',
    ],
  },
  {
    label: "Kẹo dẻo Panda Bear 24g · Dây",
    evidence: "2 tên gốc: CC kẹo dẻo PANDABEAR 24d/8x10x6g/24g / CC kẹo dẻo PANDABEAR 24dâyx10góix24g; giá 39.483 – 40.045 ₫",
    productIds: [
      'bf4ef9ac-1821-4264-a6e7-85aec755925b',
      '3f4b1991-48f3-4753-b485-d8935a7550e4',
    ],
  },
  {
    label: "Kẹo ngậm Mentos vị nho · Hộp",
    evidence: "2 tên gốc: Kẹo ngậm MT GRAPE DISP 12x1.7g(5g) / Kẹo ngậm MT GRAPE DISP 12x12x17.5g(35g); giá 138.987 ₫",
    productIds: [
      'e4420ce9-c46e-4fb1-b972-15d9f8ef2e5f',
      '574523f2-9c5f-412d-ba8f-e48e8b6db108',
    ],
  },
  {
    label: "Kẹo ngậm Mentos vị đào · Hộp",
    evidence: "2 tên gốc: Kẹo ngậm MT PEACH DISP 12X1.7G-5G / Kẹo ngậm MT PEACH DISP 12X12X17.5G; giá 150.040 ₫",
    productIds: [
      'a07b5ba0-f496-40a0-8949-4c3cd37813b9',
      '54ba06b7-f0fd-4c3f-905c-793ce8614879',
    ],
  },
  {
    label: "Mì Hảo Hảo tôm chua cay · Gói",
    evidence: "2 tên gốc: Hảo hảo tôm CHUA CAY (gói) / Thực phẩm bổ SUNG hảo hảo hương vị mì tôm CHUA CAY 33; giá 3.867 ₫",
    productIds: [
      '9b5b2d5e-4266-45cb-be35-e590501d579a',
      '43e39980-7c65-4719-ab41-e8809ed16353',
    ],
  },
  {
    label: "Mì Hảo Hảo tôm xào chua ngọt · Gói",
    evidence: "2 tên gốc: Thực phẩm bổ SUNG hảo hảo mì xào hương vị tôm xào CHUA ngọt NEW 30 / Thực phẩm bổ SUNG hảo hảo mì xào hương vị tôm xào CHUA ngọt 33 BLOCK; giá 3.867 ₫",
    productIds: [
      'a0df8101-f31b-411f-9a61-96c19cd1d59f',
      '431bcf6d-136d-4f3f-b442-d28797259b9b',
    ],
  },
  {
    label: "Mì Kokomi tôm chua cay 65g · Gói",
    evidence: "3 tên gốc: Mì Kokomi Tôm chua cay 30gói x 65gr / Mì KOKOMI tôm CHUA CAY 33 gói X 65GR / Mì KOKOMI tôm CHUA CAY 33gói X 65GR; giá 2.431 – 2.583 ₫",
    productIds: [
      '047bafba-3dfe-4d7e-ba09-37d5de3f085f',
      'c01f0e5e-dc04-40b2-a088-1dbd3262fdb2',
      'c232b6ca-ac54-40db-ad12-77018df481ac',
    ],
  },
  {
    label: "Mì ly Modern vị lẩu Thái tôm · Ly",
    evidence: "2 tên gốc: Mì LY MODERN hương vị lẩu thái tôm 24 sơn tùng 2026 / Mì LY MODERN hương vị lẩu thái tôm 24 hè 2026; giá 7.250 ₫",
    productIds: [
      'c2d3ca59-cf3d-477f-99d6-4b83260c4a73',
      '5af6ebaf-39af-4d5f-bfd3-7a30f329c33e',
    ],
  },
  {
    label: "Mì trộn Handy Hảo Hảo tôm chua cay · Ly",
    evidence: "2 tên gốc: Mì LY HANDY hảo hảo hương vị tôm CHUA CAY 24 / Mì LY HANDY hảo hảo tôm CHUA CAY 24; giá 8.333 ₫",
    productIds: [
      '20791fb3-9232-437f-8f86-1b911a6cb212',
      'c4ab6588-5854-4be7-a842-bd64e12e4e91',
    ],
  },
  {
    label: "Nước mắm Cholimex 35 độ đạm 750ml · chai",
    evidence: "2 tên gốc: Nước mắm CHOLIMEX 35 độ đạm 750ML / Nước Mắm Cholimex 35 Độ Đạm 750ml; giá 72.501 ₫",
    productIds: [
      '0ae4f4f4-25cf-403d-b9d9-1ca123e9781a',
      'f03f58d9-69e1-418b-b30b-a4447e725b88',
    ],
  },
  {
    label: "Nước tăng lực Wake-Up 247 vị cà phê chai 330ml · Chai",
    evidence: "2 tên gốc: Thực phẩm bổ SUNG nước tăng lực vị cà phê WAKE UP 247 (qr) 4BL X 6CHAI X 330ML / Nước tăng lực vị cà phê WAKE UP 247 - 4BL X 6CHAI X 330ML; giá 7.622 – 7.636 ₫",
    productIds: [
      '43e2c61b-c2be-417d-91f2-44ad1cb568d4',
      '6f80868c-847c-4fe2-bc64-39b339652962',
    ],
  },
  {
    label: "Nước tương Thanh Vị 500ml · chai",
    evidence: "2 tên gốc: Nước Tương Thanh Vị 500ml / Nước tương THANH vị 500ML; giá 6.000 – 6.001 ₫",
    productIds: [
      '7c6a99e8-7e5a-46d4-91d2-24ddf4bf3771',
      '7bc8af5e-67fd-4ae9-b209-6e5545ccab27',
    ],
  },
  {
    label: "Nước tương hào vị 500ml · chai",
    evidence: "2 tên gốc: Nước tương hảo vị 500ML / Nước tương hào vị 500ML; giá 16.999 – 18.000 ₫",
    productIds: [
      '0861e405-981c-458a-a8e9-c9872cc62772',
      '2cd86fd7-e973-4d1a-ba25-bcc1fffe56e7',
    ],
  },
  {
    label: "Nước uống bổ sung ion Pocari Sweat 500ml · Chai",
    evidence: "2 tên gốc: Thức uống bổ sung ION POCARI SWEAT chai 500ML (Lốc 6) (24 chai/Thùng) / Thức uống bổ SUNG ION POCARI SWEAT CHAI 500ML (lốc 6); giá 12.500 ₫",
    productIds: [
      '0828d043-52ec-46e0-a678-12a66b7d4f01',
      '57486007-c68a-47e4-82cf-2783fcfb7410',
    ],
  },
  {
    label: "Sữa GrowPLUS+ Suy dinh dưỡng Đỏ 110ml · hộp",
    evidence: "3 tên gốc: SUDD gp+ đô SDD H110MLX48 / SUDD gp+ đỏ SDD H110MLX48 / SUDD gp+ đô SDD h110mlx48( trà chương trình CLB SBPS trẻ EM t1.2025); giá 10.476 ₫",
    productIds: [
      '94b71b7b-bcf5-4eb2-94d0-ec6a628e6400',
      '541fe8ad-bfb9-45b9-b61b-983a75e6982f',
      'e2e668f1-9ff6-43a6-9d28-a42f6f0b5e89',
    ],
  },
  {
    label: "Sữa TH true MILK 110ml x 48 hộp · Thùng",
    evidence: "2 tên gốc: Sữa hộp giấy TH TRUE MILK TRUE MILK 110ML X 48 / Sữa TH TRUE MILK TRUE MILK 110ML X 48; giá 258.711 – 279.408 ₫",
    productIds: [
      '1cc4f625-037b-4b89-88c9-f0a43d0cbb78',
      'e00102f0-b1d2-40b4-b79e-dd62fad44708',
    ],
  },
  {
    label: "Sữa TH true MILK 180ml x 48 hộp · Thùng",
    evidence: "2 tên gốc: Sữa TH TRUE MILK TRUE MILK 180ML X 48 / Sữa hộp TH TRUE MILK TRUE MILK 180ML X 48; giá 405.600 – 438.048 ₫",
    productIds: [
      'cfa4f5e7-8927-4bd1-b009-c2af1774d7be',
      'a7ba2aae-8b96-4869-b043-4537711ed896',
    ],
  },
  {
    label: "Sữa chua uống NuVi vị dâu 110ml · hộp",
    evidence: "2 tên gốc: NUVI sữa CHUA uống dâu hộp 110ML / NUVI sữa CHUA uống dầu hộp 110ML; giá 4.104 – 4.320 ₫",
    productIds: [
      'c2fe07fc-3f89-443a-96f4-5795565a83f5',
      'b281a398-3019-4511-97e9-7efefafa5bd1',
    ],
  },
  {
    label: "Sữa chua uống NuVi vị dâu có thạch 100ml · hộp",
    evidence: "2 tên gốc: SCU NUVI dầu có thạch H100ML X 48 KM4 / SCU NUVI dâu có thạch H100ML X 48 KM4; giá 4.860 ₫",
    productIds: [
      '57b5bc23-ae30-443f-979a-5c95fc00522a',
      '5959b083-b804-4342-b86c-679dc1415a2a',
    ],
  },
  {
    label: "Sữa chua uống TH true YOGURT 180ml x 48 hộp · Thùng",
    evidence: "2 tên gốc: Sữa CHUA TH TRUE MILK TRUE YOGURT 180ML X 48 / Sữa TH TRUE MILK TRUE YOGURT 180ML X 48; giá 329.289 – 355.632 ₫",
    productIds: [
      '6ce24c37-e411-4b23-9d87-d2406833b78c',
      '3db90ebd-fe15-4b7b-849d-3cc00beef448',
    ],
  },
  {
    label: "Sữa chua uống men sống Vinamilk Probi 65ml · Chai",
    evidence: "2 tên gốc: SCU MEN sống - VINAMILK PROBI 65ML / SCU MEN SONG - VINAMILK PROBI 65ML; giá 4.539 – 4.644 ₫",
    productIds: [
      '23863a31-2d78-4485-85ee-f9c365c4e885',
      '6dbb38c7-cd19-4299-827e-c344e9dad74d',
    ],
  },
  {
    label: "Sữa dinh dưỡng pha sẵn Värna Complete 237ml · Chai",
    evidence: "2 tên gốc: SPDDPPS VARNA COMPLETE CHAI 237 ML / SPDDPS VARNA COMPLETE CHAI 237 ML; giá 34.992 ₫",
    productIds: [
      'ec31420d-e3a7-4912-bbed-f602fa51c8bb',
      '50b6b132-c562-4acb-84a1-6fe1ca73f00d',
    ],
  },
  {
    label: "Sữa dinh dưỡng pha sẵn Värna Diabetes 237ml · Chai",
    evidence: "3 tên gốc: SPDDPS VARNA DIABETES_C237MLX24 DCM / SPDDPPS VARNA DIABETES CHAI 237 ML / SPDDPS VARNA DIABETES CHAI 237 ML; giá 34.992 ₫",
    productIds: [
      'eaa0550b-927d-4b4e-b30a-42ffae7d5f39',
      '44c1a185-2e17-4dc8-baec-d44302ec19bb',
      'e144ffa4-f362-409a-9626-8ea8e338d91c',
    ],
  },
  {
    label: "Sữa tươi tiệt trùng NutiMilk 100 Điểm có đường 110ml · Hộp",
    evidence: "2 tên gốc: NUTIMILK ST 100 điểm- ST tiệt trùng có đường hộp 110 ML / NUTIMILK ST 100 điểm -ST tiệt trùng có đường hộp 110ML; giá 5.670 ₫",
    productIds: [
      '35c67061-b2f9-408e-96e8-96699edce0b2',
      '7f369b03-3bbd-4f8b-bc3a-3698fbb5973b',
    ],
  },
  {
    label: "Thuốc lá Yett điếu dài (bao 20 điếu) · Bao",
    evidence: "2 tên gốc: YETT (điếu dài) - (20 điếu/bao) / YETT (diều dài) - (20 điều/bao); giá 11.720 ₫",
    productIds: [
      '17acd55b-31ae-4ba2-a06b-f2ac59cbfda0',
      'e7408101-4409-4198-9af6-dcf9489b5c90',
    ],
  },
  {
    label: "Thạch rau câu t hộp 416g x12 túi · Thùng",
    evidence: "3 tên gốc: Thạch RAU câu T hợp 416G X12 túi / Thạch RAU câu T hộp 416G X12 túi / Thạch râu câu T hộp 416G X12 túi; giá 156.000 ₫",
    productIds: [
      '9a1f3608-1308-4520-af5d-a9a56a483f31',
      '956866e6-3749-4b34-935a-5b59b1dbc7d5',
      'f8290a70-cca4-4133-9155-cec6fce0494e',
    ],
  },
  {
    label: "Trà tắc mật ong Cozy 455ml · Chai",
    evidence: "2 tên gốc: Trà tắc mật ONG (nhãn hiệu cozy) 455ML / Trà tắc mật ong (Nhãn hiệu Cozy) (455ml); giá 7.500 ₫",
    productIds: [
      '4f1e740a-0dfd-4862-9b50-ab4cfb05721d',
      '304c4ded-2e72-4357-95ac-e005243ba6f6',
    ],
  },
  {
    label: "Trà vải Cozy 455ml · Chai",
    evidence: "2 tên gốc: Trà vải (nhãn hiệu cozy) 455ML / Trà vải (Nhãn hiệu Cozy) (455ml); giá 7.500 ₫",
    productIds: [
      'f32ce83a-36ba-4c96-a63d-e952eca2a666',
      'c02f89f2-769b-4218-a3a2-ffc2d72a5f12',
    ],
  },
  {
    label: "Trà đào sả Cozy 455ml · Chai",
    evidence: "2 tên gốc: Trà đào sả (Nhãn hiệu Cozy) (455ml) / Trà đào sả (nhãn hiệu cozy) 455ML; giá 7.500 ₫",
    productIds: [
      '895e3c39-7bc4-4367-9bfe-80e84516f2a5',
      '9eacae34-22be-4921-83c3-b27daaba6e7b',
    ],
  },
  {
    label: "Tương ớt PET 270g · chai",
    evidence: "2 tên gốc: Tương ớt PET 270G / Tương Ớt Pet 270g; chỉ có dòng hàng tặng 0 ₫",
    productIds: [
      'bc73c72d-e69d-4bef-94ee-71e88b944e05',
      '2d124cab-afb5-454c-856a-cdef8ecb2366',
    ],
  },
  {
    label: "Tương ớt PET 830g · chai",
    evidence: "2 tên gốc: Tương Ớt Pet 830 X 12 / Tương ớt PET 830 X 12; giá 27.800 – 29.500 ₫",
    productIds: [
      '74cc46da-9c99-4973-8294-5bde77c58c2a',
      '0f81d576-a1d7-4f22-a54e-080c4b8a70b5',
    ],
  },
  {
    label: "Xúc xích Bé Khỏe heo hầm hạt sen 30g x 50 cây · ca",
    evidence: "2 tên gốc: xúc xích Bé khỏe HEO hầm hạt SEN CA 30g*50 / Bé khỏe HEO hầm hạt SEN CA 30g*50; giá 121.500 ₫",
    productIds: [
      'aee719bb-0463-44e6-ad9a-cf2ebde4ae6e',
      '2aa19b7f-59d2-416b-9354-4b78bfde165b',
    ],
  },
  {
    label: "Xúc xích heo Thánh Gióng 35g · Gói",
    evidence: "2 tên gốc: Xúc xích thảnh giống 35GR / Xúc xích THANH giòng 35GR; giá 17.500 ₫",
    productIds: [
      '94d8da5f-cac3-46ae-9299-9f3b0fb01479',
      '4cd32bbe-10a2-473f-a802-e2099db6d745',
    ],
  },
  {
    label: "Xốt bò kho gói 90g · Gói",
    evidence: "2 tên gốc: Xốt Bò Kho Gói 90g / Xốt bò KHO gói 90G; giá 9.000 – 10.000 ₫",
    productIds: [
      '1c6184cb-cafc-4ef1-9f7a-2d873aed83e8',
      '25f171a3-3a01-4545-ba14-fa4233c1ad99',
    ],
  },
  {
    label: "Xốt gà chiên nước mắm 90g · Gói",
    evidence: "2 tên gốc: Xốt gà chiên nước mắm 90G / Xốt Gà Chiên Nước Mắm 90g; giá 7.200 – 7.500 ₫",
    productIds: [
      '0a87b139-f1c1-40f1-9640-f2e1132dcb69',
      'c63b9485-ee0a-4006-b7ef-257c83ed1878',
    ],
  },
  {
    label: "Đệ nhất mì gia hương vị thịt bằm 30 · Gói",
    evidence: "2 tên gốc: Đệ nhất mì GIA hương vị thịt bằm 30 / Đệ nhất mì GIA hương vị thịt băm 30; giá 6.900 – 7.300 ₫",
    productIds: [
      '872cd03b-cfce-4846-81d7-895352fa4b00',
      '8e4d4af0-2d68-4c34-acf8-39769bef86b1',
    ],
  },
  {
    label: "Ớt khô sate hũ tt 100g · chai",
    evidence: "2 tên gốc: Ớt khô SATE hũ TT 100G / Ớt Khô Sate Hũ Tt 100g; giá 17.000 ₫",
    productIds: [
      '399e1bb8-b3eb-4292-80ec-92103ca77b15',
      '80bed9cc-0e73-4d18-b357-370d53b78b03',
    ],
  },
])

// Same display name and unit, but NOT proven to be the same physical product.
// They stay separate cards; the card shows the original supplier name so the
// owner can tell them apart. Documentation only, not read by the app.
export const AMBIGUOUS_PRODUCT_GROUPS = Object.freeze([
  {
    label: "Hủ tiếu Cung Đình vị bò khô",
    reason: "Tên gốc ghi \"bò khô\" và \"bò KHO\": có thể là hai vị khác nhau.",
    productIds: ['20517109-94ec-46bd-8746-b46d5f418934', 'b5dec1a2-5b3a-4530-a682-5e90540e115d'],
  },
  {
    label: "Kẹo ngậm Mentos vị nho",
    reason: "Hai bản ghi cùng nhà cung cấp, cùng ĐVT và trùng giá đến từng đồng trên hai hóa đơn (vị đào 150.040 ₫, vị nho 138.987 ₫) được gộp. Bản ghi quy cách 12×12×1,75g giá thấp hơn khoảng 3,6 lần nên giữ riêng.",
    productIds: ['51725854-e30c-4122-b9d1-ca86bfa4bbcf', '574523f2-9c5f-412d-ba8f-e48e8b6db108', 'e4420ce9-c46e-4fb1-b972-15d9f8ef2e5f'],
  },
  {
    label: "Kẹo ngậm Mentos vị đào",
    reason: "Hai bản ghi cùng nhà cung cấp, cùng ĐVT và trùng giá đến từng đồng trên hai hóa đơn (vị đào 150.040 ₫, vị nho 138.987 ₫) được gộp. Bản ghi quy cách 12×12×1,75g giá thấp hơn khoảng 3,6 lần nên giữ riêng.",
    productIds: ['35de22eb-a7df-42af-9de0-8d21e390e26c', '54ba06b7-f0fd-4c3f-905c-793ce8614879', 'a07b5ba0-f496-40a0-8949-4c3cd37813b9'],
  },
  {
    label: "Mì Gấu Đỏ vị chay x 30 gói",
    reason: "Hậu tố \"SP\" và \"RN\" chưa rõ nghĩa, giá chênh 13% (69.712 và 79.000 ₫).",
    productIds: ['12330898-7126-4f69-b032-28a312d6db66', '3912ca58-0d27-40f7-9cfd-97869d67f56b'],
  },
  {
    label: "Sữa chua nha đam ít đường Vinamilk 100g",
    reason: "Một bản ghi có mã 07NH12 giá 14.904 ₫, bản kia 7.452 ₫ (đúng gấp đôi): quy cách tính giá khác nhau.",
    productIds: ['14302680-8657-4935-8e36-a0b105d84656', 'c13a242b-8744-4072-a34c-19b3e4dd5807'],
  },
  {
    label: "Trà đào sả Cozy 320ml",
    reason: "Bản \"tết\" và bản thường có giá khác nhau trên cùng một hóa đơn (7.916 và 7.500 ₫): bao bì khác nhau.",
    productIds: ['baf01e89-2f46-4913-94af-0886e6d5fcee', 'fec43f77-34fb-4b5a-b7e3-03e2d209276b'],
  },
])
