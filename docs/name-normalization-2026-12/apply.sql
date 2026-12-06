-- Áp dụng tên hiển thị đã duyệt (chỉ cột display_name + display_name_source).
-- Điều kiện: migration 20261206090000_product_display_name_lifecycle.sql đã chạy.
-- Mỗi dòng chỉ ghi khi tên gốc và tên hiển thị hiện tại còn đúng như lúc lập manifest
-- và tên chưa bị người dùng sửa tay (display_name_source <> MANUAL).
BEGIN;
UPDATE public.products SET display_name = 'Bánh cracker AFC lúa mì 215,6g', display_name_source = 'CATALOG'
 WHERE id = 'a316c61f-0f91-4c71-acd9-699ba4043293' AND product_name = 'AFC lúa mì 215.6GRX16'
   AND display_name IS NOT DISTINCT FROM 'AFC lúa mì 215.6grx16'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh ăn sáng C’est Bon sợi thịt gà 5 cái', display_name_source = 'CATALOG'
 WHERE id = '5b3fdb9c-429d-4b60-ac93-3c9446f9354d' AND product_name = 'Bánh ănsáng cest5p-gà_3y22'
   AND display_name IS NOT DISTINCT FROM 'Bánh ăn sáng C’est Bon vị gà 5P'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh ăn sáng C’est Bon sợi thịt gà 5 cái', display_name_source = 'CATALOG'
 WHERE id = '6d53f089-1847-46d9-86fe-1de3f5d0cf3c' AND product_name = 'Bánh cest5p-gà wcup_3y26'
   AND display_name IS NOT DISTINCT FROM NULL
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh ăn sáng C’est Bon vị phô mai 5 cái', display_name_source = 'CATALOG'
 WHERE id = 'd6505bac-ff5a-4e90-82bc-d5f8d708ef01' AND product_name = 'Bánh cest5p-pm_wcup_3y26'
   AND display_name IS NOT DISTINCT FROM NULL
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh Custas Orion vị dưa lưới 23,5g x 12 cái', display_name_source = 'CATALOG'
 WHERE id = '80eb92da-f90a-405b-b19c-fb69a8084bdb' AND product_name = 'Bánh CSTS MELON 23.5g_12p_5y26'
   AND display_name IS NOT DISTINCT FROM NULL
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh bông lan Custas 12 cái', display_name_source = 'CATALOG'
 WHERE id = 'd061b451-14a8-467e-a80c-6141036d734c' AND product_name = 'Bánh CUSTAS 12P (9y16)'
   AND display_name IS NOT DISTINCT FROM 'Bánh custas 12p (9y16)'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bột giặt ABA xanh 380g', display_name_source = 'CATALOG'
 WHERE id = 'e090d52c-1dcd-405c-943c-bdec3fec353f' AND product_name = 'BG ABA XANH 380G'
   AND display_name IS NOT DISTINCT FROM 'Bg ABA xanh 380g'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh quy Marie Cosy 272g', display_name_source = 'CATALOG'
 WHERE id = '8e2c07bf-7d6b-45e3-83a7-8d015fb656f0' AND product_name = 'COSY BANH QUY MARIE 272GX16 HOP'
   AND display_name IS NOT DISTINCT FROM 'Cosy banh quy marie 272gx16 hop'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh quy Marie Cosy 336g', display_name_source = 'CATALOG'
 WHERE id = '679b18e8-b23f-487c-bf66-f02b2d95592d' AND product_name = 'COSY MARIE BANH QUY 336GRX10H'
   AND display_name IS NOT DISTINCT FROM 'Cosy marie banh quy 336grx10h'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Nước ngọt Coca-Cola ít đường chai 1,5L x 6', display_name_source = 'CATALOG'
 WHERE id = '865cb79e-47a2-4caf-8220-c54f67d3c703' AND product_name = 'Đồ uống COKE LESS SUGAR 1.5L 6 PET SF'
   AND display_name IS NOT DISTINCT FROM 'Đồ uống coke less sugar 1.5l 6 PET sf'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Nhang muỗi Jumbo Vape K5 hộp 10 khoanh', display_name_source = 'CATALOG'
 WHERE id = '65f15970-87c1-40f1-8a78-b3e55fb798db' AND product_name = 'JUMBO VAPE K5 10KHOANH'
   AND display_name IS NOT DISTINCT FROM 'Jumbo vape k5 10khoanh'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Kẹo dẻo Chupa Chups Sour Belt hộp 60 thanh x 8,4g', display_name_source = 'CATALOG'
 WHERE id = '3e9b06a4-603f-45da-acff-49d1f9d1464b' AND product_name = 'Kđèo CC SOUR BELT 14 hộp X60 THANH X8.4G'
   AND display_name IS NOT DISTINCT FROM 'Kđèo cc sour belt 14 hộp x60 thanh x8.4g'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Kẹo Dynamite BigBang túi 1kg (thùng 8 túi)', display_name_source = 'CATALOG'
 WHERE id = 'edcd9575-e6ca-4007-8e77-a14a11917541' AND product_name = 'Kẹo Dynamite BigBang 1kgx8'
   AND display_name IS NOT DISTINCT FROM 'Kẹo Dynamite bigbang 1kgx8'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh quy Kinh Đô dừa 405g', display_name_source = 'CATALOG'
 WHERE id = '455d7f22-ef69-4e52-a81b-10770b8cfaa0' AND product_name = 'KINH DO BANH QUY DUA 405GRX10 TUI'
   AND display_name IS NOT DISTINCT FROM 'Kinh Đô banh quy dua 405grx10 tui'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh quy Kinh Đô mứt nho 405g', display_name_source = 'CATALOG'
 WHERE id = '806a605c-c4e5-4fa8-8354-4ea1029e91c3' AND product_name = 'KINH DO BANH QUY MUT NHO 405GRX10 TUI'
   AND display_name IS NOT DISTINCT FROM 'Kinh Đô banh quy mut nho 405grx10 tui'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Sữa Kun socola lúa mạch 110ml x 48 hộp', display_name_source = 'CATALOG'
 WHERE id = '83cf1b92-c50d-4307-a1f9-1a1b86905acd' AND product_name = 'KUN SOCOLA lúa mạch 110MLX48'
   AND display_name IS NOT DISTINCT FROM 'Kun socola lúa mạch 110mlx48'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Sữa Kun socola lúa mạch 180ml x 48 hộp', display_name_source = 'CATALOG'
 WHERE id = '6b0a4cea-7b82-4ce3-a1f7-2caf3770b4d3' AND product_name = 'KUN SOCOLA lúa mạch 180MLX48'
   AND display_name IS NOT DISTINCT FROM 'Kun socola lúa mạch 180mlx48'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh quy bơ LU thập cẩm 320g', display_name_source = 'CATALOG'
 WHERE id = '5357c017-16c4-4542-ae77-3f1413cfafb0' AND product_name = 'LU BANH QUY BO THAP CAM 320GRX12HT ATM'
   AND display_name IS NOT DISTINCT FROM 'Lu banh quy bo thap cam 320grx12ht atm'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Hủ tiếu Nhịp Sống sườn heo', display_name_source = 'CATALOG'
 WHERE id = '38156506-bebe-4965-b610-15fa22047abe' AND product_name = 'Nhịp sống hương vị hủ tiếu sườn HCO 30'
   AND display_name IS NOT DISTINCT FROM 'Nhịp sống hương vị hủ tiếu sườn hco 30'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh quy Oreo kem vani hộp giấy 270,6g', display_name_source = 'CATALOG'
 WHERE id = 'a039c271-5d52-4f28-a27c-8f3d79dc3688' AND product_name = 'OREO VANILLA HOPGIAY 270.6GRX12HG ICONIC'
   AND display_name IS NOT DISTINCT FROM 'Oreo vanilla hopgiay 270.6grx12hg iconic'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Ớt sa tế khô TT hũ 100g', display_name_source = 'CATALOG'
 WHERE id = '399e1bb8-b3eb-4292-80ec-92103ca77b15' AND product_name = 'Ớt khô SATE hũ TT 100G'
   AND display_name IS NOT DISTINCT FROM 'Ớt khô sate hũ tt 100g'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Ớt sa tế khô TT hũ 100g', display_name_source = 'CATALOG'
 WHERE id = '80bed9cc-0e73-4d18-b357-370d53b78b03' AND product_name = 'Ớt Khô Sate Hũ Tt 100g'
   AND display_name IS NOT DISTINCT FROM 'Ớt khô sate hũ tt 100g'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Ớt sa tế TT hũ 150g', display_name_source = 'CATALOG'
 WHERE id = '4f6cc832-846f-4539-9516-2909d69e0f90' AND product_name = 'Ớt SATE hũ TT 150G'
   AND display_name IS NOT DISTINCT FROM 'Ớt sate hũ tt 150g'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh Peppie Richy vị dâu khay 360g', display_name_source = 'CATALOG'
 WHERE id = 'ebac740b-f18c-44c0-8815-85c797340dac' AND product_name = 'PEPPIC KHAY vị dâu 360GX12'
   AND display_name IS NOT DISTINCT FROM 'Peppic khay vị dâu 360gx12'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Bánh Peppie Richy vị dâu khay 360g', display_name_source = 'CATALOG'
 WHERE id = 'a7bfb2c8-ff22-4851-8709-18cc94167376' AND product_name = 'PEPPIE KHAY vị dâu 360GX12'
   AND display_name IS NOT DISTINCT FROM 'Peppie khay vị dâu 360gx12'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Xốt mayonnaise Aji-mayo vị nguyên bản 260g', display_name_source = 'CATALOG'
 WHERE id = 'f53eef5d-c77f-4af4-8d9f-48e58cda89e1' AND product_name = 'Xốt MAYONNAISE vị nguyên bản AJI-MAYO 260GT11'
   AND display_name IS NOT DISTINCT FROM 'Xốt mayonnaise vị nguyên bản aji-mayo 260gt11'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây', display_name_source = 'CATALOG'
 WHERE id = '98a46ded-173e-41ba-86eb-8f668ae7d135' AND product_name = 'xúc xích bé khoẻ HEO hầm hạt SEN CA 21*50'
   AND display_name IS NOT DISTINCT FROM 'Xúc xích bé khoẻ heo hầm hạt sen ca 21*50'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
UPDATE public.products SET display_name = 'Xúc xích Bé Khỏe heo hầm hạt sen 21g x 50 cây', display_name_source = 'CATALOG'
 WHERE id = '54a5c1f5-c3d0-4064-81f2-559ce2066551' AND product_name = 'XX BK HEO hầm hạt SEN CA 21*50'
   AND display_name IS NOT DISTINCT FROM 'Xx bk heo hầm hạt sen ca 21*50'
   AND display_name_source IS DISTINCT FROM 'MANUAL';
-- Kỳ vọng: 28 dòng được cập nhật. Kiểm tra trước khi COMMIT:
SELECT count(*) AS updated FROM public.products WHERE display_name_source = 'CATALOG' AND id IN ('a316c61f-0f91-4c71-acd9-699ba4043293', '5b3fdb9c-429d-4b60-ac93-3c9446f9354d', '6d53f089-1847-46d9-86fe-1de3f5d0cf3c', 'd6505bac-ff5a-4e90-82bc-d5f8d708ef01', '80eb92da-f90a-405b-b19c-fb69a8084bdb', 'd061b451-14a8-467e-a80c-6141036d734c', 'e090d52c-1dcd-405c-943c-bdec3fec353f', '8e2c07bf-7d6b-45e3-83a7-8d015fb656f0', '679b18e8-b23f-487c-bf66-f02b2d95592d', '865cb79e-47a2-4caf-8220-c54f67d3c703', '65f15970-87c1-40f1-8a78-b3e55fb798db', '3e9b06a4-603f-45da-acff-49d1f9d1464b', 'edcd9575-e6ca-4007-8e77-a14a11917541', '455d7f22-ef69-4e52-a81b-10770b8cfaa0', '806a605c-c4e5-4fa8-8354-4ea1029e91c3', '83cf1b92-c50d-4307-a1f9-1a1b86905acd', '6b0a4cea-7b82-4ce3-a1f7-2caf3770b4d3', '5357c017-16c4-4542-ae77-3f1413cfafb0', '38156506-bebe-4965-b610-15fa22047abe', 'a039c271-5d52-4f28-a27c-8f3d79dc3688', '399e1bb8-b3eb-4292-80ec-92103ca77b15', '80bed9cc-0e73-4d18-b357-370d53b78b03', '4f6cc832-846f-4539-9516-2909d69e0f90', 'ebac740b-f18c-44c0-8815-85c797340dac', 'a7bfb2c8-ff22-4851-8709-18cc94167376', 'f53eef5d-c77f-4af4-8d9f-48e58cda89e1', '98a46ded-173e-41ba-86eb-8f668ae7d135', '54a5c1f5-c3d0-4064-81f2-559ce2066551');
COMMIT;
