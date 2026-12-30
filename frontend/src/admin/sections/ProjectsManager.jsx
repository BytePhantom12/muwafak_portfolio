import { useState, useEffect } from 'react';
import { HiPlus, HiPencil, HiTrash, HiCheck, HiXMark, HiEye, HiChevronUp, HiChevronDown } from 'react-icons/hi2';
import { portfolioAPI, uploadAPI, resolveBackendUrl } from '../../services/api';
import { cloudinaryUrl, IMAGE_SIZES } from '../../utils/cloudinary';
import { usePortfolioData } from '../../context/usePortfolioData';
import { PROJECT_CATEGORIES, normalizeProjectCategories, projectMatchesCategory, resolveCategoryOrder, sortProjectsByCategory } from '../../utils/projectCategory';
import { CASE_STUDY_FIELDS, normalizeCaseStudy, normalizeEvidenceUrl } from '../../utils/projectCaseStudy';
import Modal from '../../components/Modal';
import FileUpload from '../../components/FileUpload';

// Helper function to get image URL
const getImageUrl = (imagePath) => {
  if (!imagePath) return null;
  const url = typeof imagePath === 'object' ? (imagePath.secure_url || imagePath.url || imagePath.secureUrl) : imagePath;
  if (!url) return null;

  // If it starts with /uploads, it's an uploaded file
  if (url.startsWith('/uploads')) {
    return resolveBackendUrl(url);
  }

  // Admin list previews are thumbnails; no reason to pull the full-size original.
  return cloudinaryUrl(url, { width: IMAGE_SIZES.adminThumb, crop: 'limit' });
};

export default function ProjectsManager() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // True while an image upload is in flight; saving then would store the old image.
  const [uploading, setUploading] = useState(false);
  const [categoryOrder, setCategoryOrder] = useState(PROJECT_CATEGORIES);
  const [orderDirty, setOrderDirty] = useState(false);

  // Modal states
  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState('add'); // 'add', 'edit', 'view'
  const [editingProject, setEditingProject] = useState(null);

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    categories: [],
    image: null,
    tags: [''],
    liveUrl: '',
    githubUrl: '',
    featured: false,
    featuredPriority: '',
    caseStudy: normalizeCaseStudy(),
  });

  const [_uploadedImage, setUploadedImage] = useState(null);
  const { portfolioData, refreshPortfolio } = usePortfolioData();

  useEffect(() => {
    // keep in sync if portfolioData changes
    if (portfolioData?.projects) setProjects(portfolioData.projects);
    setCategoryOrder(resolveCategoryOrder(portfolioData?.projectCategoryOrder));
    setOrderDirty(false);
    setLoading(false);
  }, [portfolioData]);

  const moveCategory = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= categoryOrder.length) return;
    const next = [...categoryOrder];
    [next[index], next[target]] = [next[target], next[index]];
    setCategoryOrder(next);
    setOrderDirty(true);
  };

  const resetOrder = () => {
    setCategoryOrder(resolveCategoryOrder(portfolioData?.projectCategoryOrder));
    setOrderDirty(false);
  };

  const saveOrder = async () => {
    if (saving) return;
    try {
      setSaving(true);
      await portfolioAPI.updateSection('projectCategoryOrder', categoryOrder);
      await refreshPortfolio();
      alert('Category order saved!');
    } catch (error) {
      console.error('Error saving category order:', error);
      alert('Failed to save category order: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  // Preview the list in the same order the public site will show it.
  const sortedProjects = sortProjectsByCategory(projects, categoryOrder);

  const openModal = (mode, project = null) => {
    setModalMode(mode);
    setEditingProject(project);

    if (mode === 'add') {
      setFormData({ title: '', description: '', categories: [], image: null, tags: [''], liveUrl: '', githubUrl: '', featured: false, featuredPriority: '', caseStudy: normalizeCaseStudy() });
      setUploadedImage(null);
    } else if (mode === 'edit' && project) {
      setFormData({
        title: project.title || '',
        description: project.description || '',
        categories: normalizeProjectCategories(project),
        image: project.image,
        tags: Array.isArray(project.technologies)
          ? project.technologies
          : (project.tags ? project.tags.split(',').map((tag) => tag.trim()) : ['']),
        liveUrl: project.liveUrl,
        githubUrl: project.githubUrl,
        featured: project.isFeatured ?? project.featured ?? false,
        featuredPriority: project.featuredPriority ?? '',
        caseStudy: normalizeCaseStudy(project.caseStudy),
      });
      setUploadedImage(null);
    } else if (mode === 'view' && project) {
      setFormData({
        title: project.title || '',
        description: project.description || '',
        categories: normalizeProjectCategories(project),
        image: project.image,
        tags: Array.isArray(project.technologies)
          ? project.technologies
          : (project.tags ? project.tags.split(',').map((tag) => tag.trim()) : ['']),
        liveUrl: project.liveUrl,
        githubUrl: project.githubUrl,
        featured: project.isFeatured ?? project.featured ?? false,
        featuredPriority: project.featuredPriority ?? '',
        caseStudy: normalizeCaseStudy(project.caseStudy),
      });
    }

    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setModalMode('add');
    setEditingProject(null);
    setFormData({ title: '', description: '', categories: [], image: null, tags: [''], liveUrl: '', githubUrl: '', featured: false, featuredPriority: '', caseStudy: normalizeCaseStudy() });
    setUploadedImage(null);
  };

  const handleImageUpload = async (fileData) => {
    if (!fileData) {
      setUploadedImage(null);
      setFormData((prev) => ({ ...prev, image: null }));
      return;
    }

    setUploading(true);
    try {
      const response = await uploadAPI.uploadFile(fileData.file, 'project');
      const imgData = {
        secure_url: response.data.url || response.data.secure_url,
        public_id: response.data.publicId || response.data.public_id,
        width: response.data.width || null,
        height: response.data.height || null,
        format: response.data.format || null
      };
      setUploadedImage(imgData);
      // Functional update: the upload can take seconds, and the user may keep typing meanwhile.
      // Spreading the `formData` captured when the upload started would revert those keystrokes.
      setFormData((prev) => ({ ...prev, image: imgData }));
    } catch (error) {
      console.error('Error uploading image:', error);
      alert('Failed to upload image: ' + error.message);
    } finally {
      setUploading(false);
    }
  };

  const handleAdd = async () => {
    if (saving) return; // Prevent duplicate submissions

    try {
      setSaving(true);
      const newProject = {
        title: formData.title,
        description: formData.description,
        category: formData.categories[0],
        categories: formData.categories,
        image: formData.image,
        technologies: formData.tags.filter(t => t.trim() !== ''),
        liveUrl: formData.liveUrl,
        githubUrl: formData.githubUrl,
        featured: formData.featured,
        featuredPriority: formData.featured && formData.featuredPriority !== '' ? Number(formData.featuredPriority) : null,
        caseStudy: normalizeCaseStudy(formData.caseStudy),
      };
      
      await portfolioAPI.createProject(newProject);
      await refreshPortfolio();
      alert('Project added successfully!');
      closeModal();
    } catch (error) {
      console.error('Error adding project:', error);
      alert('Failed to add project: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (saving) return; // Prevent duplicate submissions

    try {
      setSaving(true);
      const projectData = {
        title: formData.title,
        description: formData.description,
        category: formData.categories[0],
        categories: formData.categories,
        image: formData.image,
        technologies: formData.tags.filter(t => t.trim() !== ''),
        liveUrl: formData.liveUrl,
        githubUrl: formData.githubUrl,
        featured: formData.featured,
        featuredPriority: formData.featured && formData.featuredPriority !== '' ? Number(formData.featuredPriority) : null,
        caseStudy: normalizeCaseStudy(formData.caseStudy),
      };

      await portfolioAPI.updateProject(editingProject._id, projectData);
      await refreshPortfolio();
      alert('Project updated successfully!');
      closeModal();
    } catch (error) {
      console.error('Error updating project:', error);
      alert('Failed to update project: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (saving) return; // Prevent duplicate operations
    if (confirm('Are you sure you want to delete this project?')) {
      try {
        setSaving(true);
        await portfolioAPI.deleteProject(id);
        await refreshPortfolio();
        alert('Project deleted successfully!');
      } catch (error) {
        console.error('Error deleting project:', error);
        alert('Failed to delete project: ' + error.message);
      } finally {
        setSaving(false);
      }
    }
  };

  const invalidPriority = formData.featured && formData.featuredPriority !== '' &&
    !(Number.isSafeInteger(Number(formData.featuredPriority)) && Number(formData.featuredPriority) > 0);

  const invalidEvidenceUrl = Boolean(formData.caseStudy.evidenceUrl.trim()) &&
    !normalizeEvidenceUrl(formData.caseStudy.evidenceUrl);

  const addTag = () => {
    setFormData({ ...formData, tags: [...formData.tags, ''] });
  };

  const updateTag = (index, value) => {
    const newTags = [...formData.tags];
    newTags[index] = value;
    setFormData({ ...formData, tags: newTags });
  };

  const removeTag = (index) => {
    setFormData({ ...formData, tags: formData.tags.filter((_, i) => i !== index) });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="w-8 h-8 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col gap-3 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between mb-6">
        <h2 className="text-2xl font-bold font-display text-gradient">Projects</h2>
        <button
          onClick={() => openModal('add')}
          className="btn-primary text-sm"
          disabled={saving}
        >
          <HiPlus className="w-4 h-4" />
          Add Project
        </button>
      </div>

      {/* Category order: projects on the public site are grouped by category in this order */}
      <div className="glass-card rounded-2xl p-4 sm:p-5 mb-6">
        <div className="mb-3 flex flex-col gap-2 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between">
          <div>
            <h3 className="text-base font-semibold text-text-primary">Category Order</h3>
            <p className="text-sm text-text-muted">Prioritized featured projects come first. All others are listed once, grouped by their earliest category in this order.</p>
          </div>
          {orderDirty && (
            <div className="flex gap-2">
              <button onClick={saveOrder} className="btn-primary text-sm" disabled={saving}>
                <HiCheck className="w-4 h-4" />
                {saving ? 'Saving...' : 'Save Order'}
              </button>
              <button onClick={resetOrder} className="btn-outline text-sm" disabled={saving}>
                <HiXMark className="w-4 h-4" />
                Reset
              </button>
            </div>
          )}
        </div>
        <ol className="space-y-2">
          {categoryOrder.map((category, index) => (
            <li key={category} className="flex items-center gap-3 rounded-xl bg-border-base/10 px-3 py-2">
              <span className="w-6 text-sm font-semibold text-text-muted">{index + 1}.</span>
              <span className="flex-1 text-sm font-medium text-text-primary">{category}</span>
              <span className="text-xs text-text-muted">
                {projects.filter((project) => projectMatchesCategory(project, category)).length} projects
              </span>
              <button
                onClick={() => moveCategory(index, -1)}
                className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-accent transition-colors disabled:opacity-30"
                disabled={saving || index === 0}
                title="Move up"
                aria-label={`Move ${category} up`}
              >
                <HiChevronUp className="w-4 h-4" />
              </button>
              <button
                onClick={() => moveCategory(index, 1)}
                className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-accent transition-colors disabled:opacity-30"
                disabled={saving || index === categoryOrder.length - 1}
                title="Move down"
                aria-label={`Move ${category} down`}
              >
                <HiChevronDown className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ol>
      </div>

      {/* Projects Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {sortedProjects.map((project) => (
          <div key={project._id} className="glass-card rounded-2xl overflow-hidden">
            {getImageUrl(project.image) ? (
              <div className="h-48 bg-gradient-to-br from-accent/10 to-accent-dark/10 flex items-center justify-center overflow-hidden">
                <img
                  src={getImageUrl(project.image)}
                  alt={project.title}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="h-48 bg-gradient-to-br from-accent/10 to-accent-dark/10" aria-hidden="true" />
            )}
            <div className="p-4 sm:p-5">
              <div className="mb-3 flex flex-col gap-2 min-[430px]:flex-row min-[430px]:items-start min-[430px]:justify-between">
                <h3 className="min-w-0 break-words text-lg font-semibold text-text-primary">{project.title}</h3>
                <div className="flex shrink-0 gap-1">
                  <button
                    onClick={() => openModal('view', project)}
                    className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-accent transition-colors"
                    title="View"
                  >
                    <HiEye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => openModal('edit', project)}
                    className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-accent transition-colors"
                    disabled={saving}
                    title="Edit"
                  >
                    <HiPencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDelete(project._id)}
                    className="p-1.5 rounded-lg hover:bg-border-base/30 text-text-muted hover:text-red-500 transition-colors"
                    disabled={saving}
                    title="Delete"
                  >
                    <HiTrash className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="mb-2 flex flex-wrap gap-2">
                {normalizeProjectCategories(project).map(category => (
                  <span key={category} className="inline-block text-xs font-semibold px-2 py-1 rounded-lg bg-border-base/40 text-text-secondary">{category}</span>
                ))}
              </div>
              <p className="text-sm text-text-muted mb-3 line-clamp-2">{project.description}</p>
              <div className="flex flex-wrap gap-2">
                {(project.technologies || []).map((tag, idx) => (
                  <span key={idx} className="text-xs px-2 py-1 rounded-lg bg-accent/10 text-accent border border-accent/20">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Modal */}
      <Modal
        isOpen={showModal}
        onClose={closeModal}
        title={
          modalMode === 'add' ? 'Add New Project' :
            modalMode === 'edit' ? 'Edit Project' :
              'View Project'
        }
        size="lg"
      >
        <div className="space-y-6">
          {/* Project Image */}
          <div>
            <FileUpload
              label="Project Image"
              accept="image/*"
              value={getImageUrl(formData.image)}
              onChange={handleImageUpload}
              type="image"
              placeholder="Upload project screenshot or image"
            />
          </div>

          {/* Project Title */}
          <div>
            <label className="block text-sm font-medium text-text-primary mb-2">Project Title</label>
            <input
              type="text"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              className="form-input"
              placeholder="e.g., E-commerce Platform"
              disabled={modalMode === 'view'}
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-sm font-medium text-text-primary mb-2">Description</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={4}
              className="form-input resize-none"
              placeholder="Brief description of the project..."
              disabled={modalMode === 'view'}
            />
          </div>

          {/* Categories */}
          <fieldset>
            <legend className="block text-sm font-medium text-text-primary mb-2">Categories</legend>
            <p className="mb-2 text-xs text-text-muted">Choose all applicable categories. Each project appears only once in All.</p>
            <div className="flex flex-wrap gap-3">
              {PROJECT_CATEGORIES.map(category => (
                <label key={category} className="flex items-center gap-2 rounded-lg border border-border-base/30 px-3 py-2 text-sm text-text-primary">
                  <input
                    type="checkbox"
                    checked={formData.categories.includes(category)}
                    disabled={modalMode === 'view'}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setFormData(prev => ({
                        ...prev,
                        categories: checked ? [...prev.categories, category] : prev.categories.filter(value => value !== category),
                      }));
                    }}
                  />
                  {category}
                </label>
              ))}
            </div>
          </fieldset>

          {/* Optional case study */}
          <fieldset className="space-y-4 rounded-xl border border-border-base/40 p-4">
            <legend className="px-2 text-sm font-medium text-text-primary">Case Study (optional)</legend>
            <p className="text-xs text-text-muted">These details appear under Read More only. Leave any section blank to hide it.</p>
            {CASE_STUDY_FIELDS.map(({ key, label, placeholder }) => (
              <label key={key} className="block">
                <span className="mb-2 block text-sm font-medium text-text-primary">{label}</span>
                <textarea
                  value={formData.caseStudy[key]}
                  onChange={(e) => setFormData(prev => ({ ...prev, caseStudy: { ...prev.caseStudy, [key]: e.target.value } }))}
                  rows={3}
                  className="form-input resize-y"
                  placeholder={placeholder}
                  disabled={modalMode === 'view'}
                />
              </label>
            ))}
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-text-primary">Screenshots / walkthrough URL</span>
              <input type="url" value={formData.caseStudy.evidenceUrl}
                onChange={(e) => setFormData(prev => ({ ...prev, caseStudy: { ...prev.caseStudy, evidenceUrl: e.target.value } }))}
                className="form-input" placeholder="https://..." disabled={modalMode === 'view'} aria-invalid={invalidEvidenceUrl}
              />
              {invalidEvidenceUrl && <span className="mt-1 block text-xs text-red-600">Enter a valid HTTP or HTTPS link.</span>}
            </label>
          </fieldset>

          <fieldset className="space-y-3 rounded-xl border border-border-base/40 p-4">
            <legend className="px-2 text-sm font-medium text-text-primary">Project visibility</legend>
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input type="checkbox" checked={formData.featured} disabled={modalMode === 'view'}
                onChange={(e) => {
                  const featured = e.target.checked;
                  setFormData(prev => ({ ...prev, featured, featuredPriority: featured ? prev.featuredPriority : '' }));
                }}
              />
              Featured project
            </label>
            {formData.featured && (
              <label className="block">
                <span className="block mb-2 text-sm font-medium text-text-primary">Featured priority (optional)</span>
                <input type="number" min="1" step="1" value={formData.featuredPriority}
                  onChange={(e) => setFormData(prev => ({ ...prev, featuredPriority: e.target.value }))}
                  className="form-input" placeholder="e.g., 1" disabled={modalMode === 'view'} aria-invalid={invalidPriority}
                />
                <span className="mt-1 block text-xs text-text-muted">
                  Lower numbers appear first, before category grouping. Blank keeps the regular order.
                </span>
                {invalidPriority && <span className="mt-1 block text-xs text-red-600">Enter a positive whole number.</span>}
              </label>
            )}
          </fieldset>

          {/* Technologies */}
          <div>
            <label className="block text-sm font-medium text-text-primary mb-2">Technologies</label>
            <div className="space-y-2">
              {formData.tags.map((tag, index) => (
                <div key={index} className="flex gap-2">
                  <input
                    type="text"
                    value={tag}
                    onChange={(e) => updateTag(index, e.target.value)}
                    className="form-input flex-1"
                    placeholder="e.g., React"
                    disabled={modalMode === 'view'}
                  />
                  {modalMode !== 'view' && formData.tags.length > 1 && (
                    <button
                      onClick={() => removeTag(index)}
                      className="p-3 rounded-xl hover:bg-border-base/30 text-text-muted hover:text-red-500 transition-colors"
                    >
                      <HiTrash className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              {modalMode !== 'view' && (
                <button
                  onClick={addTag}
                  className="text-sm text-accent hover:text-[#242E35] transition-colors"
                >
                  + Add Technology
                </button>
              )}
            </div>
          </div>

          {/* URLs */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">Live/Demo URL</label>
              <input
                type="url"
                value={formData.liveUrl}
                onChange={(e) => setFormData({ ...formData, liveUrl: e.target.value })}
                className="form-input"
                placeholder="https://example.com"
                disabled={modalMode === 'view'}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">GitHub URL</label>
              <input
                type="url"
                value={formData.githubUrl}
                onChange={(e) => setFormData({ ...formData, githubUrl: e.target.value })}
                className="form-input"
                placeholder="https://github.com/username/repo"
                disabled={modalMode === 'view'}
              />
            </div>
          </div>

          {/* Action Buttons */}
          {modalMode !== 'view' && (
            <div className="flex gap-3 pt-4">
              <button
                onClick={modalMode === 'add' ? handleAdd : handleUpdate}
                className="btn-primary flex-1"
                disabled={saving || uploading || !formData.title || !formData.description || !formData.categories.length || invalidPriority || invalidEvidenceUrl}
              >
                {saving || uploading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {uploading ? 'Uploading...' : 'Saving...'}
                  </>
                ) : (
                  <>
                    <HiCheck className="w-4 h-4" />
                    {modalMode === 'add' ? 'Add Project' : 'Update Project'}
                  </>
                )}
              </button>
              <button
                onClick={closeModal}
                className="btn-outline flex-1"
                disabled={saving}
              >
                <HiXMark className="w-4 h-4" />
                Cancel
              </button>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
