import React, { useMemo, useRef, useState } from 'react';
import {
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AdminMenuItem, MenuCategoryRecord } from '../../types/admin';
import type { MenuItemAvailability } from '../../types/menu';
import { adminApi, AdminApiError, fileToDataUrl } from './adminApi';
import { formatINR } from './format';

interface MenuViewProps {
  token: string;
  isOwner: boolean;
  categories: MenuCategoryRecord[];
  items: AdminMenuItem[];
  onRefresh: () => Promise<void>;
}

interface DishFormState {
  id: string | null;
  name: string;
  description: string;
  price: string;
  category: string;
  image: string;
  isVeg: boolean;
  isBestseller: boolean;
  availability: MenuItemAvailability;
}

const EMPTY_FORM = (defaultCategory: string): DishFormState => ({
  id: null,
  name: '',
  description: '',
  price: '',
  category: defaultCategory,
  image: '',
  isVeg: true,
  isBestseller: false,
  availability: 'available',
});

export const MenuView: React.FC<MenuViewProps> = ({
  token,
  isOwner,
  categories,
  items,
  onRefresh,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [newCategoryName, setNewCategoryName] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<DishFormState>(() =>
    EMPTY_FORM(categories[0]?.name ?? 'Starters')
  );
  const [uploadingImage, setUploadingImage] = useState(false);
  const [savingDish, setSavingDish] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AdminMenuItem | null>(null);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== 'All' && item.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, selectedCategory, query]);

  const handleAvailabilityChange = async (
    item: AdminMenuItem,
    availability: MenuItemAvailability
  ) => {
    setError(null);
    setSuccess(null);
    setBusyId(item.id);
    try {
      await adminApi.updateMenuItem(token, item.id, { availability });
      await onRefresh();
      setSuccess(`"${item.name}" marked as ${availability.replace('_', ' ')}.`);
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not update dish availability.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    setError(null);
    setSuccess(null);
    setCreatingCategory(true);
    try {
      await adminApi.createCategory(token, trimmed);
      setNewCategoryName('');
      await onRefresh();
      setSuccess(`Category "${trimmed}" added.`);
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not add category.'
      );
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleDeleteCategory = async (cat: MenuCategoryRecord) => {
    setError(null);
    setSuccess(null);
    try {
      await adminApi.deleteCategory(token, cat.id);
      if (selectedCategory === cat.name) setSelectedCategory('All');
      await onRefresh();
      setSuccess(`Category "${cat.name}" removed.`);
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not delete category.'
      );
    }
  };

  const openCreateModal = () => {
    setError(null);
    setForm(EMPTY_FORM(categories[0]?.name ?? 'Starters'));
    setFormOpen(true);
  };

  const openEditModal = (item: AdminMenuItem) => {
    setError(null);
    setForm({
      id: item.id,
      name: item.name,
      description: item.description,
      price: String(item.price),
      category: item.category,
      image: item.image,
      isVeg: item.isVeg,
      isBestseller: item.isBestseller,
      availability: item.availability,
    });
    setFormOpen(true);
  };

  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > 3 * 1024 * 1024) {
      setError('Image must be 3 MB or smaller (JPEG, PNG, or WebP).');
      e.target.value = '';
      return;
    }
    setUploadingImage(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const uploaded = await adminApi.uploadImage(token, dataUrl);
      setForm((prev) => ({ ...prev, image: uploaded.url }));
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Image upload failed.'
      );
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const parsedPrice = Number(form.price);
    if (!form.name.trim()) {
      setError('Dish name is required.');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setError('Enter a valid positive price in ₹.');
      return;
    }
    if (!form.image.trim()) {
      setError('Upload a dish image (JPEG, PNG, or WebP) before saving.');
      return;
    }

    setSavingDish(true);
    try {
      if (form.id) {
        await adminApi.updateMenuItem(token, form.id, {
          name: form.name.trim(),
          description: form.description.trim(),
          price: parsedPrice,
          category: form.category,
          image: form.image.trim(),
          isVeg: form.isVeg,
          isBestseller: form.isBestseller,
          availability: form.availability,
        });
        setSuccess(`"${form.name.trim()}" updated and synced to customer menu.`);
      } else {
        await adminApi.createMenuItem(token, {
          name: form.name.trim(),
          description: form.description.trim(),
          price: parsedPrice,
          category: form.category,
          image: form.image.trim(),
          isVeg: form.isVeg,
          isBestseller: form.isBestseller,
          availability: form.availability,
        });
        setSuccess(`"${form.name.trim()}" added to live menu.`);
      }
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not save dish.'
      );
    } finally {
      setSavingDish(false);
    }
  };

  const handleDeleteDish = async () => {
    if (!deleteTarget) return;
    setError(null);
    setSuccess(null);
    setBusyId(deleteTarget.id);
    try {
      await adminApi.deleteMenuItem(token, deleteTarget.id);
      setSuccess(`"${deleteTarget.name}" deleted from menu.`);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not delete dish.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-['Playfair_Display'] text-2xl sm:text-3xl font-semibold text-white">
            Menu Management
          </h1>
          <p className="text-sm text-neutral-400 mt-1 tabular-nums">
            {items.length} dishes across {categories.length} categories. Changes reflect live on the customer storefront.
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] text-[#0B0B0B] text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add Dish
          </button>
        )}
      </div>

      {!isOwner && (
        <div className="rounded-xl border border-white/[0.08] bg-[#141414] px-4 py-3 text-xs text-neutral-400">
          Staff access: you can toggle dish availability (Available / Unavailable / Sold out). Only Owners can create, edit, or delete dishes and categories.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      {success && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {success}
        </div>
      )}

      {/* Categories Strip & Owner Add */}
      <section className="bg-[#141414] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategory('All')}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-medium border transition-colors ${
              selectedCategory === 'All'
                ? 'bg-[#E59B3B] border-[#E59B3B] text-[#0B0B0B]'
                : 'bg-[#0B0B0B] border-white/[0.08] text-neutral-300 hover:text-white'
            }`}
          >
            All <span className="tabular-nums opacity-75">{items.length}</span>
          </button>
          {categories.map((cat) => {
            const active = selectedCategory === cat.name;
            return (
              <div key={cat.id} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategory(cat.name)}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[#E59B3B] border-[#E59B3B] text-[#0B0B0B]'
                      : 'bg-[#0B0B0B] border-white/[0.08] text-neutral-300 hover:text-white'
                  }`}
                >
                  {cat.name}{' '}
                  <span className="tabular-nums opacity-75">
                    {cat.itemCount}
                  </span>
                </button>
                {isOwner && cat.itemCount === 0 && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteCategory(cat)}
                    aria-label={`Delete empty category ${cat.name}`}
                    className="min-h-[38px] min-w-[34px] flex items-center justify-center rounded-lg text-neutral-500 hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search dishes by name or description…"
              className="w-full min-h-[42px] rounded-xl bg-[#0B0B0B] border border-white/[0.08] pl-10 pr-4 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
            />
          </div>

          {isOwner && (
            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New category name"
                className="min-h-[42px] w-full sm:w-48 rounded-xl bg-[#0B0B0B] border border-white/[0.08] px-3 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#E59B3B]"
              />
              <button
                type="submit"
                disabled={creatingCategory || !newCategoryName.trim()}
                className="min-h-[42px] px-4 rounded-xl bg-[#202020] border border-white/[0.08] hover:border-white/20 text-xs font-semibold text-white disabled:opacity-40 whitespace-nowrap"
              >
                Add
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Dishes Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredItems.map((item) => (
          <article
            key={item.id}
            className="bg-[#141414] border border-white/[0.08] rounded-2xl overflow-hidden flex flex-col"
          >
            <div className="flex gap-3.5 p-4">
              <img
                src={item.image}
                alt={item.name}
                loading="lazy"
                className="w-20 h-20 rounded-xl object-cover bg-[#0B0B0B] shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white leading-snug">
                    {item.name}
                  </h3>
                  <span className="text-sm font-semibold text-[#F5C16C] tabular-nums shrink-0">
                    {formatINR(item.price)}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-400 mt-1">
                  {item.category} ·{' '}
                  <span className={item.isVeg ? 'text-emerald-400' : 'text-rose-400'}>
                    {item.isVeg ? 'Veg' : 'Non-veg'}
                  </span>
                  {item.isBestseller && ' · Bestseller'}
                </p>
                <p className="text-xs text-neutral-500 mt-1.5 line-clamp-2">
                  {item.description}
                </p>
              </div>
            </div>

            <div className="mt-auto px-4 py-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
              <label className="sr-only" htmlFor={`avail-${item.id}`}>
                Availability for {item.name}
              </label>
              <select
                id={`avail-${item.id}`}
                value={item.availability}
                disabled={busyId === item.id}
                onChange={(e) =>
                  void handleAvailabilityChange(
                    item,
                    e.target.value as MenuItemAvailability
                  )
                }
                className="min-h-[38px] rounded-lg bg-[#0B0B0B] border border-white/[0.1] px-2.5 text-xs font-medium text-neutral-200 focus:outline-none focus:border-[#E59B3B]"
              >
                <option value="available">Available</option>
                <option value="unavailable">Unavailable</option>
                <option value="sold_out">Sold out</option>
              </select>

              {isOwner && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    aria-label={`Edit ${item.name}`}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.06]"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(item)}
                    aria-label={`Delete ${item.name}`}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      {/* Add / Edit Dish Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => setFormOpen(false)}
          />
          <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#141414] border border-white/[0.1] rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">
                {form.id ? 'Edit Dish' : 'Add New Dish'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label="Close modal"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDish} className="space-y-4">
              {/* Image Upload */}
              <div className="flex items-center gap-4">
                <div className="w-20 h-20 rounded-xl bg-[#0B0B0B] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center text-[11px] text-neutral-500">
                  {form.image ? (
                    <img
                      src={form.image}
                      alt="Dish preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    'No image'
                  )}
                </div>
                <div className="space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handleImageFile(e)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingImage}
                    className="inline-flex items-center gap-2 min-h-[40px] px-3.5 rounded-xl bg-[#202020] border border-white/[0.1] text-xs font-medium text-white hover:border-white/25 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#E59B3B]" />
                    {uploadingImage ? 'Uploading…' : 'Upload image'}
                  </button>
                  <p className="text-[11px] text-neutral-500">
                    JPEG, PNG, or WebP · Max 3 MB · SVG blocked.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">
                  Dish name
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white focus:outline-none focus:border-[#E59B3B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-300 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  className="w-full rounded-xl bg-[#0B0B0B] border border-white/[0.1] p-3 text-sm text-white focus:outline-none focus:border-[#E59B3B]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">
                    Price (₹)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={form.price}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, price: e.target.value }))
                    }
                    className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#E59B3B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">
                    Category
                  </label>
                  <select
                    value={form.category}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, category: e.target.value }))
                    }
                    className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3 text-sm text-white focus:outline-none focus:border-[#E59B3B]"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.name}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">
                    Availability
                  </label>
                  <select
                    value={form.availability}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        availability: e.target.value as MenuItemAvailability,
                      }))
                    }
                    className="w-full min-h-[44px] rounded-xl bg-[#0B0B0B] border border-white/[0.1] px-3 text-sm text-white focus:outline-none focus:border-[#E59B3B]"
                  >
                    <option value="available">Available</option>
                    <option value="unavailable">Unavailable</option>
                    <option value="sold_out">Sold out</option>
                  </select>
                </div>
                <div className="flex flex-col justify-end gap-2 pb-1">
                  <label className="inline-flex items-center gap-2 text-xs text-neutral-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isVeg}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          isVeg: e.target.checked,
                        }))
                      }
                      className="accent-[#E59B3B] w-4 h-4"
                    />
                    Vegetarian
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-neutral-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isBestseller}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          isBestseller: e.target.checked,
                        }))
                      }
                      className="accent-[#E59B3B] w-4 h-4"
                    />
                    Bestseller badge
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-white/[0.1] text-sm text-neutral-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingDish || uploadingImage}
                  className="min-h-[44px] px-5 rounded-xl bg-[#E59B3B] hover:bg-[#F5C16C] disabled:opacity-50 text-sm font-semibold text-[#0B0B0B]"
                >
                  {savingDish ? 'Saving…' : form.id ? 'Save Changes' : 'Add Dish'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/75"
            onClick={() => setDeleteTarget(null)}
          />
          <div className="relative w-full max-w-sm bg-[#171717] border border-white/[0.1] rounded-2xl p-6 space-y-4">
            <h3 className="text-lg font-semibold text-white">
              Delete "{deleteTarget.name}"?
            </h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              This removes the dish from the live customer menu immediately. Existing order snapshots keep their historical item name and price.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] px-4 rounded-xl border border-white/[0.1] text-sm text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={() => void handleDeleteDish()}
                className="min-h-[42px] px-4 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-sm font-semibold text-white"
              >
                Delete Dish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
