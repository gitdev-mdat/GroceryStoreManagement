-- Hoàn tác: trả display_name về đúng giá trị trước khi áp dụng (chỉ dòng chưa bị sửa tiếp).
BEGIN;
UPDATE public.products SET display_name = 'AFC lúa mì 215.6grx16', display_name_source = NULL
 WHERE id = 'a316c61f-0f91-4c71-acd9-699ba4043293' AND display_name = 'Bánh cracker AFC lúa mì 215,6g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Bánh ăn sáng C’est Bon vị gà 5P', display_name_source = NULL
 WHERE id = '5b3fdb9c-429d-4b60-ac93-3c9446f9354d' AND display_name = 'Bánh ăn sáng C’est Bon sợi thịt gà 5 cái' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = NULL, display_name_source = NULL
 WHERE id = '6d53f089-1847-46d9-86fe-1de3f5d0cf3c' AND display_name = 'Bánh ăn sáng C’est Bon sợi thịt gà 5 cái' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = NULL, display_name_source = NULL
 WHERE id = 'd6505bac-ff5a-4e90-82bc-d5f8d708ef01' AND display_name = 'Bánh ăn sáng C’est Bon vị phô mai 5 cái' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = NULL, display_name_source = NULL
 WHERE id = '80eb92da-f90a-405b-b19c-fb69a8084bdb' AND display_name = 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Bánh custas 12p (9y16)', display_name_source = NULL
 WHERE id = 'd061b451-14a8-467e-a80c-6141036d734c' AND display_name = 'Bánh bông lan Custas 12 cái' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Bg ABA xanh 380g', display_name_source = NULL
 WHERE id = 'e090d52c-1dcd-405c-943c-bdec3fec353f' AND display_name = 'Bột giặt ABA xanh 380g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Cosy banh quy marie 272gx16 hop', display_name_source = NULL
 WHERE id = '8e2c07bf-7d6b-45e3-83a7-8d015fb656f0' AND display_name = 'Bánh quy Marie Cosy 272g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Cosy marie banh quy 336grx10h', display_name_source = NULL
 WHERE id = '679b18e8-b23f-487c-bf66-f02b2d95592d' AND display_name = 'Bánh quy Marie Cosy 336g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Đồ uống coke less sugar 1.5l 6 PET sf', display_name_source = NULL
 WHERE id = '865cb79e-47a2-4caf-8220-c54f67d3c703' AND display_name = 'Nước ngọt Coca-Cola ít đường chai 1,5L x 6' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Jumbo vape k5 10khoanh', display_name_source = NULL
 WHERE id = '65f15970-87c1-40f1-8a78-b3e55fb798db' AND display_name = 'Nhang muỗi Jumbo Vape K5 hộp 10 khoanh' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Kđèo cc sour belt 14 hộp x60 thanh x8.4g', display_name_source = NULL
 WHERE id = '3e9b06a4-603f-45da-acff-49d1f9d1464b' AND display_name = 'Kẹo dẻo Chupa Chups Sour Belt hộp 60 thanh x 8,4g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Kẹo Dynamite bigbang 1kgx8', display_name_source = NULL
 WHERE id = 'edcd9575-e6ca-4007-8e77-a14a11917541' AND display_name = 'Kẹo Dynamite BigBang túi 1kg (thùng 8 túi)' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Kinh Đô banh quy dua 405grx10 tui', display_name_source = NULL
 WHERE id = '455d7f22-ef69-4e52-a81b-10770b8cfaa0' AND display_name = 'Bánh quy Kinh Đô dừa 405g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Kinh Đô banh quy mut nho 405grx10 tui', display_name_source = NULL
 WHERE id = '806a605c-c4e5-4fa8-8354-4ea1029e91c3' AND display_name = 'Bánh quy Kinh Đô mứt nho 405g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Kun socola lúa mạch 110mlx48', display_name_source = NULL
 WHERE id = '83cf1b92-c50d-4307-a1f9-1a1b86905acd' AND display_name = 'Sữa Kun socola lúa mạch 110ml x 48 hộp' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Kun socola lúa mạch 180mlx48', display_name_source = NULL
 WHERE id = '6b0a4cea-7b82-4ce3-a1f7-2caf3770b4d3' AND display_name = 'Sữa Kun socola lúa mạch 180ml x 48 hộp' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Lu banh quy bo thap cam 320grx12ht atm', display_name_source = NULL
 WHERE id = '5357c017-16c4-4542-ae77-3f1413cfafb0' AND display_name = 'Bánh quy bơ LU thập cẩm 320g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Nhịp sống hương vị hủ tiếu sườn hco 30', display_name_source = NULL
 WHERE id = '38156506-bebe-4965-b610-15fa22047abe' AND display_name = 'Hủ tiếu Nhịp Sống sườn heo' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Oreo vanilla hopgiay 270.6grx12hg iconic', display_name_source = NULL
 WHERE id = 'a039c271-5d52-4f28-a27c-8f3d79dc3688' AND display_name = 'Bánh quy Oreo kem vani hộp giấy 270,6g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Ớt khô sate hũ tt 100g', display_name_source = NULL
 WHERE id = '399e1bb8-b3eb-4292-80ec-92103ca77b15' AND display_name = 'Ớt sa tế khô TT hũ 100g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Ớt khô sate hũ tt 100g', display_name_source = NULL
 WHERE id = '80bed9cc-0e73-4d18-b357-370d53b78b03' AND display_name = 'Ớt sa tế khô TT hũ 100g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Ớt sate hũ tt 150g', display_name_source = NULL
 WHERE id = '4f6cc832-846f-4539-9516-2909d69e0f90' AND display_name = 'Ớt sa tế TT hũ 150g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Peppic khay vị dâu 360gx12', display_name_source = NULL
 WHERE id = 'ebac740b-f18c-44c0-8815-85c797340dac' AND display_name = 'Bánh Peppie Richy vị dâu khay 360g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Peppie khay vị dâu 360gx12', display_name_source = NULL
 WHERE id = 'a7bfb2c8-ff22-4851-8709-18cc94167376' AND display_name = 'Bánh Peppie Richy vị dâu khay 360g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Xốt mayonnaise vị nguyên bản aji-mayo 260gt11', display_name_source = NULL
 WHERE id = 'f53eef5d-c77f-4af4-8d9f-48e58cda89e1' AND display_name = 'Xốt mayonnaise Aji-mayo vị nguyên bản 260g' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Xúc xích bé khoẻ heo hầm hạt sen ca 21*50', display_name_source = NULL
 WHERE id = '98a46ded-173e-41ba-86eb-8f668ae7d135' AND display_name = 'Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây' AND display_name_source = 'CATALOG';
UPDATE public.products SET display_name = 'Xx bk heo hầm hạt sen ca 21*50', display_name_source = NULL
 WHERE id = '54a5c1f5-c3d0-4064-81f2-559ce2066551' AND display_name = 'Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây' AND display_name_source = 'CATALOG';
COMMIT;
