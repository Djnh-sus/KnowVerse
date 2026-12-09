-- 06m: Nâng cấp cặp màu 2 tông mặc định (tương phản cao, chiều sâu 2 sắc độ tương đồng)
--      cho 5 môn gốc (Toán, Lý, Hóa, Sinh, Tin) trên cả môn Chung lẫn bản sao Trường chưa tùy chỉnh.
--      Tuyệt đối giữ nguyên màu riêng ở các trường đã tự chỉnh màu khác bộ mặc định 06l.

begin;

update public.subjects
   set color_light = '#38bdf8',
       color_dark  = '#1d4ed8'
 where slug = 'toan'
   and (
     (color_light is null and color_dark is null)
     or (lower(color_light) = '#7dd3fc' and lower(color_dark) = '#0284c7')
   );

update public.subjects
   set color_light = '#c084fc',
       color_dark  = '#4f46e5'
 where slug = 'ly'
   and (
     (color_light is null and color_dark is null)
     or (lower(color_light) = '#c084fc' and lower(color_dark) = '#7c3aed')
   );

update public.subjects
   set color_light = '#fbbf24',
       color_dark  = '#ea580c'
 where slug = 'hoa'
   and (
     (color_light is null and color_dark is null)
     or (lower(color_light) = '#fbbf24' and lower(color_dark) = '#f59e0b')
   );

update public.subjects
   set color_light = '#2ee89a',
       color_dark  = '#0f766e'
 where slug = 'sinh'
   and (
     (color_light is null and color_dark is null)
     or (lower(color_light) = '#34d399' and lower(color_dark) = '#10b981')
   );

update public.subjects
   set color_light = '#fb5ca8',
       color_dark  = '#be185d'
 where slug = 'tin'
   and (
     (color_light is null and color_dark is null)
     or (lower(color_light) = '#f472b6' and lower(color_dark) = '#db2777')
   );

commit;
